// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// المخزون: الرصيد بالكراتين والقطع المفتوحة، والكلفة بدفعات الأقدم أولاً (بالقطع)
const { bad } = require('../http');
const { getSetting } = require('./util');

const TYPES = {
  OPENING: 'رصيد افتتاحي',
  PURCHASE: 'استلام شراء',
  SALE: 'بيع',
  POS: 'نقطة بيع',
  CANCEL: 'إلغاء / تعديل فاتورة',
  ADJ_IN: 'تسوية جرد +',
  ADJ_OUT: 'تسوية جرد −',
  TRANSFER_IN: 'نقل وارد',
  TRANSFER_OUT: 'نقل صادر',
  OPEN: 'فتح كارتون',
  CLOSE: 'غلق كارتون',
  DAMAGE: 'تالف',
};

function product(db, pid) {
  const p = db.get('SELECT * FROM products WHERE id = ?', pid);
  if (!p) throw bad('المنتج غير موجود');
  p.pack_size = Math.max(1, Number(p.pack_size) || 1);
  return p;
}

function ensureBalance(db, pid, wid) {
  db.run('INSERT OR IGNORE INTO stock_balance (product_id, warehouse_id, cartons, loose_pieces) VALUES (?, ?, 0, 0)', pid, wid);
  return db.get('SELECT cartons, loose_pieces FROM stock_balance WHERE product_id = ? AND warehouse_id = ?', pid, wid);
}

function fallbackPieceCost(db, p, wid) {
  const last = db.get('SELECT piece_cost FROM inventory_batches WHERE product_id = ? AND warehouse_id = ? AND qty_in > 0 ORDER BY id DESC LIMIT 1', p.id, wid)
    || db.get('SELECT piece_cost FROM inventory_batches WHERE product_id = ? AND qty_in > 0 ORDER BY id DESC LIMIT 1', p.id);
  if (last && last.piece_cost > 0) return last.piece_cost;
  return (Number(p.cost_iqd) || 0) / p.pack_size;
}

function move(db, m) {
  const mid = db.run(`INSERT INTO stock_movements (product_id, warehouse_id, type, qty_pieces, cartons_delta, loose_delta, cost_iqd, ref_type, ref_id, user_id, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  m.product_id, m.warehouse_id, m.type, m.qty_pieces || 0, m.cartons_delta || 0, m.loose_delta || 0,
  Math.round((m.cost_iqd || 0) * 100) / 100, m.ref_type || null, m.ref_id || null, m.user_id || null, m.notes || null).id;
  for (const u of m.usage || []) db.run('INSERT INTO batch_usage (movement_id, batch_id, pieces, piece_cost) VALUES (?, ?, ?, ?)', mid, u.batch_id, u.pieces, u.piece_cost);
  if (m.cartons_delta || m.loose_delta) {
    ensureBalance(db, m.product_id, m.warehouse_id);
    db.run('UPDATE stock_balance SET cartons = cartons + ?, loose_pieces = loose_pieces + ? WHERE product_id = ? AND warehouse_id = ?',
      m.cartons_delta || 0, m.loose_delta || 0, m.product_id, m.warehouse_id);
  }
  return mid;
}

// استهلاك الدفعات (الأقدم أولاً) ⇒ الكلفة الإجمالية
function consumeFifo(db, p, wid, pieces) {
  let left = pieces;
  let cost = 0;
  const usage = [];
  const batches = db.all('SELECT id, qty_left, piece_cost FROM inventory_batches WHERE product_id = ? AND warehouse_id = ? AND qty_left > 0 ORDER BY received_at, id', p.id, wid);
  for (const b of batches) {
    if (left <= 0) break;
    const take = Math.min(left, b.qty_left);
    db.run('UPDATE inventory_batches SET qty_left = qty_left - ? WHERE id = ?', take, b.id);
    usage.push({ batch_id: b.id, pieces: take, piece_cost: b.piece_cost });
    cost += take * b.piece_cost;
    left -= take;
  }
  if (left > 0) {
    // بيع بالسالب: نكلّفه بآخر كلفة معروفة ونسجّل عجزاً يُغطّى من أول وارد
    const pc = fallbackPieceCost(db, p, wid);
    cost += left * pc;
    db.run('INSERT INTO inventory_batches (product_id, warehouse_id, source_type, qty_in, qty_left, piece_cost) VALUES (?, ?, ?, ?, ?, ?)',
      p.id, wid, 'DEFICIT', -left, -left, pc);
  }
  return { cost, usage };
}

function addBatch(db, p, wid, pieces, pieceCost, sourceType, sourceId) {
  let qtyLeft = pieces;
  // تغطية العجز السابق (بيع بالسالب) أولاً
  const deficits = db.all('SELECT id, qty_left FROM inventory_batches WHERE product_id = ? AND warehouse_id = ? AND qty_left < 0 ORDER BY id', p.id, wid);
  for (const d of deficits) {
    if (qtyLeft <= 0) break;
    const absorb = Math.min(qtyLeft, -d.qty_left);
    db.run('UPDATE inventory_batches SET qty_left = qty_left + ? WHERE id = ?', absorb, d.id);
    qtyLeft -= absorb;
  }
  return db.run('INSERT INTO inventory_batches (product_id, warehouse_id, source_type, source_id, qty_in, qty_left, piece_cost) VALUES (?, ?, ?, ?, ?, ?, ?)',
    p.id, wid, sourceType, sourceId || null, pieces, qtyLeft, pieceCost).id;
}

function toPieces(p, unit, qty) {
  return unit === 'piece' ? qty : qty * p.pack_size;
}

// إدخال للمخزون
function stockIn(db, o) {
  const p = product(db, o.product_id);
  const qty = Math.round(Number(o.qty) || 0);
  if (qty <= 0) return { pieces: 0, cost: 0 };
  const pieces = toPieces(p, o.unit, qty);
  const pieceCost = o.piece_cost !== undefined && o.piece_cost !== null ? Number(o.piece_cost) : fallbackPieceCost(db, p, o.warehouse_id);
  addBatch(db, p, o.warehouse_id, pieces, pieceCost, o.type, o.ref_id);
  move(db, {
    product_id: p.id,
    warehouse_id: o.warehouse_id,
    type: o.type,
    qty_pieces: pieces,
    cartons_delta: o.unit === 'piece' ? 0 : qty,
    loose_delta: o.unit === 'piece' ? qty : 0,
    cost_iqd: pieces * pieceCost,
    ref_type: o.ref_type,
    ref_id: o.ref_id,
    user_id: o.user_id,
    notes: o.notes,
  });
  // قطع بيعت بالسالب قبل وصول كارتونها: يُفتح من الوارد ما يغطيها (المجموع نفسه) — عدا الجرد لأنه يضبط الرقمين كما عُدّا
  if (o.unit !== 'piece' && o.ref_type !== 'count') {
    const bal = ensureBalance(db, p.id, o.warehouse_id);
    if (bal.loose_pieces < 0 && bal.cartons > 0) {
      const need = Math.min(Math.ceil(-bal.loose_pieces / p.pack_size), bal.cartons);
      move(db, {
        product_id: p.id, warehouse_id: o.warehouse_id, type: 'OPEN', cartons_delta: -need, loose_delta: need * p.pack_size, user_id: o.user_id, ref_type: o.ref_type, ref_id: o.ref_id, notes: 'فتح تلقائي لتغطية قطع مباعة بالسالب',
      });
    }
  }
  return { pieces, cost: pieces * pieceCost };
}

// إخراج من المخزون (بيع، نقل، تالف…) ⇒ الكلفة
function stockOut(db, o) {
  const p = product(db, o.product_id);
  const qty = Math.round(Number(o.qty) || 0);
  if (qty <= 0) return { pieces: 0, cost: 0 };
  const wid = o.warehouse_id;
  const bal = ensureBalance(db, p.id, wid);
  const allowNeg = o.allowNegative !== undefined ? o.allowNegative
    : (getSetting(db, 'allow_negative_stock', '1') === '1' && !p.exclude_negative_orders);
  const pieces = toPieces(p, o.unit, qty);
  let cartonsDelta = 0;
  let looseDelta = 0;
  if (o.unit === 'piece') {
    // القطع من الكارتون المفتوح أولاً، وإن لم تكفِ نفتح كراتين تلقائياً
    let loose = bal.loose_pieces;
    let cartons = bal.cartons;
    if (loose < qty && cartons > 0) {
      const need = Math.min(Math.ceil((qty - loose) / p.pack_size), cartons);
      move(db, {
        product_id: p.id, warehouse_id: wid, type: 'OPEN', cartons_delta: -need, loose_delta: need * p.pack_size, user_id: o.user_id, ref_type: o.ref_type, ref_id: o.ref_id, notes: 'فتح تلقائي للبيع بالقطعة',
      });
      loose += need * p.pack_size;
      cartons -= need;
    }
    if (loose < qty && !allowNeg) throw bad(`القطع غير كافية: ${p.name} (المتوفر ${loose} قطعة)`);
    looseDelta = -qty;
  } else {
    if (bal.cartons < qty && !allowNeg) throw bad(`الكمية غير كافية: ${p.name} (المتوفر ${bal.cartons} كارتون)`);
    cartonsDelta = -qty;
  }
  const { cost, usage } = consumeFifo(db, p, wid, pieces);
  move(db, {
    product_id: p.id,
    warehouse_id: wid,
    type: o.type,
    qty_pieces: -pieces,
    cartons_delta: cartonsDelta,
    loose_delta: looseDelta,
    cost_iqd: cost,
    usage,
    ref_type: o.ref_type,
    ref_id: o.ref_id,
    user_id: o.user_id,
    notes: o.notes,
  });
  if (p.auto_disable_at_zero) {
    const tot = db.get('SELECT COALESCE(SUM(cartons),0) c, COALESCE(SUM(loose_pieces),0) l FROM stock_balance WHERE product_id = ?', p.id);
    if (tot.c <= 0 && tot.l <= 0) db.run("UPDATE products SET is_active = 0, updated_at = datetime('now','localtime') WHERE id = ?", p.id);
  }
  return { pieces, cost };
}

function openCarton(db, o) {
  const p = product(db, o.product_id);
  const n = Math.round(Number(o.cartons) || 0);
  if (n <= 0) throw bad('عدد الكراتين غير صحيح');
  const bal = ensureBalance(db, p.id, o.warehouse_id);
  if (bal.cartons < n) throw bad(`المتوفر ${bal.cartons} كارتون فقط`);
  move(db, {
    product_id: p.id, warehouse_id: o.warehouse_id, type: 'OPEN', cartons_delta: -n, loose_delta: n * p.pack_size, user_id: o.user_id, notes: o.notes,
  });
}

function closeCarton(db, o) {
  const p = product(db, o.product_id);
  const n = Math.round(Number(o.cartons) || 0);
  if (n <= 0) throw bad('عدد الكراتين غير صحيح');
  const bal = ensureBalance(db, p.id, o.warehouse_id);
  if (bal.loose_pieces < n * p.pack_size) throw bad(`القطع المفتوحة ${bal.loose_pieces} لا تكفي لـ${n} كارتون`);
  move(db, {
    product_id: p.id, warehouse_id: o.warehouse_id, type: 'CLOSE', cartons_delta: n, loose_delta: -n * p.pack_size, user_id: o.user_id, notes: o.notes,
  });
}

function transfer(db, o) {
  if (Number(o.from) === Number(o.to)) throw bad('اختر مخزنين مختلفين');
  const out = stockOut(db, {
    product_id: o.product_id, warehouse_id: o.from, unit: o.unit, qty: o.qty, type: 'TRANSFER_OUT', ref_type: 'transfer', user_id: o.user_id, notes: o.notes, allowNegative: false,
  });
  stockIn(db, {
    product_id: o.product_id, warehouse_id: o.to, unit: o.unit, qty: o.qty, piece_cost: out.pieces ? out.cost / out.pieces : 0, type: 'TRANSFER_IN', ref_type: 'transfer', user_id: o.user_id, notes: o.notes,
  });
}

// جرد: ضبط الرصيد على المعدود فعلياً
function adjustTo(db, o) {
  const p = product(db, o.product_id);
  const bal = ensureBalance(db, p.id, o.warehouse_id);
  const dc = Math.round(Number(o.cartons)) - bal.cartons;
  const dl = Math.round(Number(o.loose_pieces)) - bal.loose_pieces;
  const res = { cartons_diff: dc, loose_diff: dl, cost: 0 };
  const parts = [['carton', dc], ['piece', dl]];
  for (const [unit, d] of parts) {
    if (d > 0) {
      const r = stockIn(db, {
        product_id: p.id, warehouse_id: o.warehouse_id, unit, qty: d, type: 'ADJ_IN', ref_type: 'count', user_id: o.user_id, notes: o.notes,
      });
      res.cost += r.cost;
    } else if (d < 0) {
      // في الجرد لا نفتح كراتين تلقائياً: نخصم من نفس الشكل
      const pieces = toPieces(p, unit, -d);
      const { cost, usage } = consumeFifo(db, p, o.warehouse_id, pieces);
      move(db, {
        product_id: p.id, warehouse_id: o.warehouse_id, type: 'ADJ_OUT', qty_pieces: -pieces, cartons_delta: unit === 'carton' ? d : 0, loose_delta: unit === 'piece' ? d : 0, cost_iqd: cost, usage, ref_type: 'count', user_id: o.user_id, notes: o.notes,
      });
      res.cost -= cost;
    }
  }
  return res;
}

// إعادة بناء الأرصدة من الحركات (سريعة جداً، تُستعمل للتحقق)
function rebuildBalances(db) {
  db.tx(() => {
    db.exec('DELETE FROM stock_balance');
    db.exec(`INSERT INTO stock_balance (product_id, warehouse_id, cartons, loose_pieces)
             SELECT product_id, warehouse_id, SUM(cartons_delta), SUM(loose_delta) FROM stock_movements GROUP BY product_id, warehouse_id`);
  });
}

// الطلبات المعلّقة (وارد/معالجة/مؤجل) للمادة — مخزونها مخصوم أصلاً
function reservedPieces(db, pid) {
  return db.val(`SELECT COALESCE(SUM(CASE WHEN is_piece_sale = 1 THEN total_pieces ELSE qty * pack_size END),0) FROM orders
                 WHERE product_id = ? AND status IN ('PENDING','CREATED','DELAYED')`, pid) || 0;
}

function totals(db, pid) {
  const r = db.get('SELECT COALESCE(SUM(cartons),0) cartons, COALESCE(SUM(loose_pieces),0) loose FROM stock_balance WHERE product_id = ?', pid);
  const p = product(db, pid);
  return { cartons: r.cartons, loose: r.loose, pieces: r.cartons * p.pack_size + r.loose, pack_size: p.pack_size };
}

module.exports = {
  TYPES, product, ensureBalance, stockIn, stockOut, openCarton, closeCarton, transfer, adjustTo, rebuildBalances, reservedPieces, totals, fallbackPieceCost,
};
