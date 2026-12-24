// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// كلفة بضاعة فواتير الشراء:
// - توزيع مصاريف النقل/الحوالة على بضاعة فاتورة (بالكراتين أو بالقيمة) بأثر رجعي على ما بيع منها
// - تصحيح كلفة دفعات فاتورة عند تعديل سعرها
// - عكس كمية مستلمة من دفعات الفاتورة نفسها (تعديل/حذف فاتورة مؤكدة)
const { bad } = require('../http');
const { num, getSetting } = require('./util');

function localCartonCost(p, usdRate) {
  const pack = Math.max(1, Math.round(Number(p.pack_size) || 1));
  const unit = num(p.unit_cost);
  const rate = p.unit_cost_currency === 'USD' ? (num(p.usd_rate_snapshot) || usdRate || 1500) : 1;
  return Math.round(unit * pack * rate + Math.round(num(p.expenses_iqd)) + Math.round(num(p.actual_expenses_iqd)));
}
function cartonCost(p, usdRate) {
  let f = null;
  try { f = require('../routes/products').cartonCost; } catch (_) { /* ignore */ } // eslint-disable-line global-require
  return (typeof f === 'function' ? f : localCartonCost)(p, usdRate);
}

// فرق كلفة القطعة على دفعات فاتورة لمادة: يرفع/يخفض كلفة الدفعات وما بيع منها (الحركات والطلبات)
function shiftBatchCost(db, invoiceId, productId, add) {
  if (!add) return;
  const batches = db.all("SELECT id FROM inventory_batches WHERE source_type = 'PURCHASE' AND source_id = ? AND product_id = ?", invoiceId, productId);
  for (const b of batches) {
    db.run('UPDATE inventory_batches SET piece_cost = piece_cost + ? WHERE id = ?', add, b.id);
    for (const u of db.all('SELECT u.movement_id, u.pieces, m.ref_type, m.ref_id FROM batch_usage u JOIN stock_movements m ON m.id = u.movement_id WHERE u.batch_id = ?', b.id)) {
      const extra = u.pieces * add;
      db.run('UPDATE batch_usage SET piece_cost = piece_cost + ? WHERE movement_id = ? AND batch_id = ?', add, u.movement_id, b.id);
      db.run('UPDATE stock_movements SET cost_iqd = cost_iqd + ? WHERE id = ?', extra, u.movement_id);
      if (u.ref_type === 'order') db.run('UPDATE orders SET cost_iqd = cost_iqd + ? WHERE id = ?', Math.round(extra * 100) / 100, u.ref_id);
    }
  }
}

function allocateLanded(db, ctx, invoiceId, o) {
  const inv = db.get('SELECT * FROM purchase_invoices WHERE id = ?', invoiceId);
  if (!inv || inv.status !== 'CONFIRMED') throw bad('الفاتورة غير مؤكدة');
  const currency = o.currency === 'USD' ? 'USD' : 'IQD';
  const raw = num(o.amount);
  const amount = o.allow_negative ? raw : Math.abs(raw);
  if (!amount) throw bad('أدخل المبلغ');
  const rate = currency === 'USD' ? (num(o.rate) || inv.usd_rate || num(getSetting(db, 'usd_rate', '1500'))) : 1;
  const amountIqd = Math.round(amount * rate);
  const basis = o.basis === 'VALUE' ? 'VALUE' : 'CARTONS';
  const items = db.all('SELECT * FROM purchase_invoice_items WHERE invoice_id = ? AND qty_received > 0', invoiceId);
  if (!items.length) throw bad('استلم بضاعة الفاتورة أولاً ثم وزّع المصاريف');
  const weights = items.map((it) => {
    const cartons = it.is_pieces ? it.qty_received / it.pack_size : it.qty_received;
    if (basis === 'CARTONS') return cartons;
    const r = it.currency === 'USD' ? inv.usd_rate : 1;
    return (it.is_pieces ? it.qty_received : it.qty_received * it.pack_size) * it.unit_cost * r;
  });
  const W = weights.reduce((s, w) => s + w, 0);
  if (W <= 0) throw bad('لا يمكن التوزيع (أوزان صفرية)');
  return db.tx(() => {
    let txId = o.cash_tx_id || null;
    if (!o.no_cash) {
      txId = db.run(`INSERT INTO cash_tx (box_id, currency, amount, type, category, ref_type, ref_id, notes, user_id)
        VALUES (?, ?, ?, 'EXPENSE', ?, 'purchase', ?, ?, ?)`, o.box_id, currency, -amount, o.category || 'TRANSPORT', inv.id,
      o.notes || `مصاريف على فاتورة شراء ${inv.invoice_number}`, ctx.user.id).id;
    }
    const details = [];
    items.forEach((it, i) => {
      const share = (amountIqd * weights[i]) / W;
      const pieces = it.is_pieces ? it.qty_received : it.qty_received * it.pack_size;
      if (pieces <= 0 || !share) return;
      const add = share / pieces;
      shiftBatchCost(db, inv.id, it.product_id, add);
      // المصاريف التقديرية للمادة = مصاريف هذه الشحنة للكارتون (للتسعير القادم) — لا تُلمس عند عكس توزيع
      // ولا بأجور حوالة الدفعات (keep_estimate) حتى لا تمسح تقدير النقل بمبلغ صغير
      if (amount > 0 && !o.keep_estimate) {
        const p = db.get('SELECT * FROM products WHERE id = ?', it.product_id);
        const perCarton = Math.round(add * p.pack_size);
        const newCost = cartonCost({ ...p, expenses_iqd: perCarton }, num(getSetting(db, 'usd_rate', '1500')));
        db.run("UPDATE products SET expenses_iqd = ?, cost_iqd = ?, updated_at = datetime('now','localtime') WHERE id = ?", perCarton, newCost, p.id);
        if (newCost !== p.cost_iqd) {
          db.run('INSERT INTO product_price_history (product_id, user_id, old_cost, new_cost, old_sell, new_sell, old_unit, new_unit, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            p.id, ctx.user.id, p.cost_iqd, newCost, p.sell_price_iqd, p.sell_price_iqd, p.unit_price_iqd, p.unit_price_iqd, `مصاريف فاتورة ${inv.invoice_number}`);
        }
        details.push({ product_id: it.product_id, share: Math.round(share), per_carton: perCarton });
      } else details.push({ product_id: it.product_id, share: Math.round(share) });
    });
    let allocationId = null;
    if (!o.no_record) {
      allocationId = db.run('INSERT INTO landed_allocations (invoice_id, cash_tx_id, category, amount_iqd, basis, notes, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        inv.id, txId, o.category || 'TRANSPORT', amountIqd, basis, o.notes || null, ctx.user.id).id;
    }
    db.run('UPDATE purchase_invoices SET landed_iqd = landed_iqd + ? WHERE id = ?', amountIqd, inv.id);
    return {
      amount_iqd: amountIqd, details, allocation_id: allocationId, cash_tx_id: txId,
    };
  });
}

// عكس كمية مستلمة من فاتورة: تُسحب من دفعات الفاتورة نفسها أولاً (الأحدث)، وما بيع منها يُسحب من بقية الدفعات
// (الأقدم أولاً) وإلا عجز بالسالب. الحركة «استلام شراء» بالسالب حتى لا تُحسب خسارة جرد بالتقارير.
function reversePurchase(db, ctx, o) {
  const p = db.get('SELECT * FROM products WHERE id = ?', o.productId);
  if (!p) throw bad('المنتج غير موجود');
  const pack = Math.max(1, Number(p.pack_size) || 1);
  const qty = Math.round(Number(o.qty) || 0);
  if (qty <= 0) return { pieces: 0, cost: 0 };
  const wid = o.warehouseId;
  const isPiece = o.unit === 'piece';
  const pieces = isPiece ? qty : qty * pack;
  db.run('INSERT OR IGNORE INTO stock_balance (product_id, warehouse_id, cartons, loose_pieces) VALUES (?, ?, 0, 0)', p.id, wid);
  const bal = db.get('SELECT cartons, loose_pieces FROM stock_balance WHERE product_id = ? AND warehouse_id = ?', p.id, wid);
  const insertMove = (m) => {
    const mid = db.run(`INSERT INTO stock_movements (product_id, warehouse_id, type, qty_pieces, cartons_delta, loose_delta, cost_iqd, ref_type, ref_id, user_id, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, p.id, wid, m.type, m.qty_pieces || 0, m.cartons_delta || 0, m.loose_delta || 0,
    Math.round((m.cost || 0) * 100) / 100, 'purchase', o.invoiceId, ctx.user.id, o.notes || null).id;
    for (const u of m.usage || []) db.run('INSERT INTO batch_usage (movement_id, batch_id, pieces, piece_cost) VALUES (?, ?, ?, ?)', mid, u.batch_id, u.pieces, u.piece_cost);
    if (m.cartons_delta || m.loose_delta) {
      db.run('UPDATE stock_balance SET cartons = cartons + ?, loose_pieces = loose_pieces + ? WHERE product_id = ? AND warehouse_id = ?',
        m.cartons_delta || 0, m.loose_delta || 0, p.id, wid);
    }
    return mid;
  };
  // القطع: إن لم تكفِ القطع المفتوحة نفتح كراتين (مثل البيع بالقطعة)
  if (isPiece && bal.loose_pieces < qty && bal.cartons > 0) {
    const need = Math.min(Math.ceil((qty - bal.loose_pieces) / pack), bal.cartons);
    insertMove({ type: 'OPEN', cartons_delta: -need, loose_delta: need * pack });
  }
  let left = pieces;
  let cost = 0;
  const usage = [];
  const take = (rows) => {
    for (const b of rows) {
      if (left <= 0) break;
      const t = Math.min(left, b.qty_left);
      db.run('UPDATE inventory_batches SET qty_left = qty_left - ? WHERE id = ?', t, b.id);
      usage.push({ batch_id: b.id, pieces: t, piece_cost: b.piece_cost });
      cost += t * b.piece_cost;
      left -= t;
    }
  };
  take(db.all("SELECT id, qty_left, piece_cost FROM inventory_batches WHERE source_type = 'PURCHASE' AND source_id = ? AND product_id = ? AND warehouse_id = ? AND qty_left > 0 ORDER BY id DESC",
    o.invoiceId, p.id, wid));
  if (left > 0) take(db.all('SELECT id, qty_left, piece_cost FROM inventory_batches WHERE product_id = ? AND warehouse_id = ? AND qty_left > 0 ORDER BY received_at, id', p.id, wid));
  if (left > 0) {
    const own = db.get("SELECT piece_cost FROM inventory_batches WHERE source_type = 'PURCHASE' AND source_id = ? AND product_id = ? ORDER BY id DESC LIMIT 1", o.invoiceId, p.id);
    const pc = own ? own.piece_cost : (Number(p.cost_iqd) || 0) / pack;
    cost += left * pc;
    db.run('INSERT INTO inventory_batches (product_id, warehouse_id, source_type, qty_in, qty_left, piece_cost) VALUES (?, ?, ?, ?, ?, ?)', p.id, wid, 'DEFICIT', -left, -left, pc);
    left = 0;
  }
  insertMove({
    type: 'PURCHASE', qty_pieces: -pieces, cartons_delta: isPiece ? 0 : -qty, loose_delta: isPiece ? -qty : 0, cost, usage,
  });
  return { pieces, cost };
}

module.exports = {
  allocateLanded, shiftBatchCost, reversePurchase, cartonCost,
};
