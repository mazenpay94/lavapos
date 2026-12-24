// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// المالية: الصناديق والحركات (تعديل/حذف بسجل)، التحويل وصرف العملات، السجلات (سندات القبض، الأرصدة اليومية، الأسعار…)
const { bad, notFound } = require('../http');
const {
  int, num, str, getSetting, setSetting, audit, today,
} = require('../lib/util');
const { can } = require('../auth');
const { payValues } = require('../lib/fx');

const TX_TYPES = {
  DEPOSIT: 'إيداع', WITHDRAW: 'سحب', TRANSFER_IN: 'تحويل وارد', TRANSFER_OUT: 'تحويل صادر', EXPENSE: 'مصروف', SETTLEMENT: 'تسوية توصيل',
  SALE_RECEIPT: 'قبض', REFUND: 'فرق فاتورة', SUPPLIER_PAYMENT: 'تسديد تاجر', ADVANCE: 'عربون', EXCHANGE: 'صرف عملات', OPENING: 'رصيد افتتاحي',
  DELIVERY_FEE: 'رسوم توصيل', SETTLEMENT_DIFF: 'فرق تسوية',
};
const EXPENSE_CATS = {
  RENT: 'إيجار', WORKERS: 'عمال', ADS: 'إعلان', TRANSPORT: 'نقليات', REMITTANCE: 'حوالة', COMMITMENT: 'التزامات', OTHER: 'أخرى',
};
// فلتر «النوع» بالبرنامج الحالي ⇐ أنواعنا
const TYPE_FILTER = {
  DEPOSIT: ['DEPOSIT'],
  WITHDRAW: ['WITHDRAW'],
  SALE_RECEIPT: ['SALE_RECEIPT', 'SETTLEMENT', 'SETTLEMENT_DIFF'],
  REFUND: ['REFUND'],
  EXPENSE: ['EXPENSE'],
  DELIVERY_FEE: ['DELIVERY_FEE'],
  SUPPLIER_PAYMENT: ['SUPPLIER_PAYMENT'],
  ADVANCE_PAYMENT: ['ADVANCE'],
  TRANSFER: ['TRANSFER_IN', 'TRANSFER_OUT'],
  CURRENCY_EXCHANGE: ['EXCHANGE'],
};
// الأنواع التي يغيّرها الأدمن على حركة غير مرتبطة
const EDITABLE_TYPES = ['DEPOSIT', 'WITHDRAW', 'EXPENSE', 'SALE_RECEIPT', 'REFUND', 'DELIVERY_FEE', 'SUPPLIER_PAYMENT', 'ADVANCE', 'OPENING'];

const isAdmin = (ctx) => !!(ctx.user && ctx.user.role === 'admin');

function boxBalances(db) {
  return db.all(`SELECT b.*,
      b.opening_iqd + COALESCE((SELECT SUM(amount) FROM cash_tx WHERE box_id = b.id AND currency = 'IQD' AND is_void = 0),0) AS balance_iqd,
      b.opening_usd + COALESCE((SELECT SUM(amount) FROM cash_tx WHERE box_id = b.id AND currency = 'USD' AND is_void = 0),0) AS balance_usd
    FROM cash_boxes b ORDER BY b.active DESC, b.is_default DESC, b.id`);
}

// الصندوق الخاص: رصيده للأدمن فقط
function visibleBoxes(ctx) {
  const rows = boxBalances(ctx.db);
  if (isAdmin(ctx)) return rows;
  return rows.map((b) => (b.is_private ? { ...b, balance_iqd: null, balance_usd: null } : b));
}

function addTx(db, ctx, t) {
  return db.run(`INSERT INTO cash_tx (box_id, currency, amount, type, category, ref_type, ref_id, counter_tx_id, notes, user_id, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')))`,
  t.box_id, t.currency || 'IQD', t.amount, t.type, t.category || null, t.ref_type || null, t.ref_id || null, t.counter_tx_id || null,
  t.notes || null, ctx.user.id, t.at || null).id;
}

function needBox(db, id) {
  const b = db.get('SELECT * FROM cash_boxes WHERE id = ? AND active = 1', int(id));
  if (!b) throw bad('اختر الصندوق');
  return b;
}

// غير الأدمن لا يسحب/يصرف من صندوق خاص
function needUsableBox(ctx, id) {
  const b = needBox(ctx.db, id);
  if (b.is_private && !isAdmin(ctx)) throw bad('الصندوق الخاص للأدمن فقط');
  return b;
}

function auditTx(db, ctx, t, action, newAmount, newNote) {
  db.run(`INSERT INTO cash_tx_audit (tx_id, action, type, box_id, currency, old_amount, new_amount, old_note, new_note, changed_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, t.id, action, t.type, t.box_id, t.currency, Math.abs(t.amount),
  newAmount === null || newAmount === undefined ? null : Math.abs(newAmount), t.notes || null, newNote === undefined ? null : newNote, ctx.user.id);
}

// ماذا ترتبط به الحركة (لحذفها/تعديلها بأمان)
function linkOf(db, t) {
  if (t.counter_tx_id) return { kind: 'transfer', counter: db.get('SELECT * FROM cash_tx WHERE id = ?', t.counter_tx_id) };
  if (t.ref_type === 'settlement') return { kind: 'settlement', settlement: db.get('SELECT * FROM settlements WHERE id = ?', t.ref_id) };
  const cp = db.get('SELECT * FROM customer_payments WHERE cash_tx_id = ?', t.id);
  if (cp) return { kind: 'customer_payment', row: cp };
  let sp = db.get('SELECT * FROM supplier_payments WHERE cash_tx_id = ?', t.id);
  if (!sp) { try { sp = db.get('SELECT * FROM supplier_payments WHERE fee_tx_id = ?', t.id); } catch (_) { sp = null; } }
  if (sp) return { kind: 'supplier_payment', row: sp };
  const mp = db.get('SELECT * FROM commitment_payments WHERE cash_tx_id = ?', t.id);
  if (mp) return { kind: 'commitment_payment', row: mp };
  const la = db.get('SELECT * FROM landed_allocations WHERE cash_tx_id = ?', t.id);
  if (la) return { kind: 'landed', row: la };
  return { kind: null };
}

// تعديل دفعة مورد بمنطق المشتريات نفسه: الدالة المصدّرة إن وُجدت، وإلا مسارها PUT /api/supplier-payments/:id على نفس الموجّه
function supplierPaymentUpdater(r) {
  try {
    const P = require('./purchases');
    if (typeof P.updateSupplierPayment === 'function') return (ctx, pid, b) => P.updateSupplierPayment(ctx, pid, b);
  } catch (_) { /* */ }
  const m = r && typeof r.match === 'function' ? r.match('PUT', '/api/supplier-payments/0') : null;
  if (!m) return null;
  return (ctx, pid, b) => m.route.handler({ ...ctx, params: { id: String(pid) }, body: b });
}

// نص «المرجع» للحركة
function refLabel(db, t) {
  try {
    if (t.ref_type === 'settlement') {
      const s = db.get('SELECT settlement_number, statement_no FROM settlements WHERE id = ?', t.ref_id);
      return s ? { order: null, party: `تسوية #${s.settlement_number}${s.statement_no ? ` — كشف ${s.statement_no}` : ''}` } : null;
    }
    if (t.ref_type === 'customer') {
      const c = db.get('SELECT name, phone FROM customers WHERE id = ?', t.ref_id);
      return c ? { party: c.name || c.phone } : null;
    }
    if (t.ref_type === 'supplier') {
      const s = db.get('SELECT name FROM suppliers WHERE id = ?', t.ref_id);
      return s ? { supplier: s.name } : null;
    }
    if (t.ref_type === 'purchase') {
      const i = db.get('SELECT i.invoice_number, s.name FROM purchase_invoices i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE i.id = ?', t.ref_id);
      return i ? { supplier: i.name, party: `فاتورة ${i.invoice_number}` } : null;
    }
    if (t.ref_type === 'commitment') {
      const c = db.get('SELECT name FROM commitments WHERE id = ?', t.ref_id);
      return c ? { party: c.name } : null;
    }
  } catch (_) { /* مرجع محذوف */ }
  return null;
}

// إعادة حساب فاتورة شراء بعد حذف دفعة (نفس منطق المشتريات؛ نستعمل دالتها إن كانت مُصدَّرة)
function recalcPurchaseInvoice(db, id) {
  try {
    // eslint-disable-next-line global-require
    const P = require('./purchases');
    if (typeof P.recalcInvoice === 'function') { P.recalcInvoice(db, id); return; }
  } catch (_) { /* نكمل بالنسخة المحلية */ }
  const inv = db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
  if (!inv) return;
  const t = db.get(`SELECT COALESCE(SUM(CASE WHEN currency='IQD' THEN line_total ELSE 0 END),0) iqd,
                           COALESCE(SUM(CASE WHEN currency='USD' THEN line_total ELSE 0 END),0) usd FROM purchase_invoice_items WHERE invoice_id = ?`, id);
  const paid = db.get('SELECT COALESCE(SUM(applied_iqd),0) iqd, COALESCE(SUM(applied_usd),0) usd FROM supplier_payment_invoices WHERE invoice_id = ?', id);
  const totalIqd = Math.round(t.iqd);
  const totalUsd = Math.round(t.usd * 100) / 100;
  let ps = 'UNPAID';
  if ((totalIqd > 0 || totalUsd > 0) && paid.iqd >= totalIqd && paid.usd >= totalUsd - 0.009) ps = 'PAID';
  else if (paid.iqd > 0 || paid.usd > 0) ps = 'PARTIAL';
  db.run('UPDATE purchase_invoices SET paid_iqd = ?, paid_usd = ?, payment_status = ? WHERE id = ?', paid.iqd, paid.usd, ps, id);
}

// عكس توزيع مصاريف على بضاعة فاتورة شراء (نفس أوزان التوزيع لكن بالسالب) — مثل reverseLandedCost بالبرنامج الحالي
function reverseLanded(db, alloc) {
  const inv = db.get('SELECT * FROM purchase_invoices WHERE id = ?', alloc.invoice_id);
  if (!inv) return;
  const items = db.all('SELECT * FROM purchase_invoice_items WHERE invoice_id = ? AND qty_received > 0', inv.id);
  const weights = items.map((it) => {
    const cartons = it.is_pieces ? it.qty_received / it.pack_size : it.qty_received;
    if (alloc.basis !== 'VALUE') return cartons;
    const r = it.currency === 'USD' ? inv.usd_rate : 1;
    return (it.is_pieces ? it.qty_received : it.qty_received * it.pack_size) * it.unit_cost * r;
  });
  const W = weights.reduce((s, w) => s + w, 0);
  if (W > 0) {
    items.forEach((it, i) => {
      const share = (alloc.amount_iqd * weights[i]) / W;
      const pieces = it.is_pieces ? it.qty_received : it.qty_received * it.pack_size;
      if (pieces <= 0 || share <= 0) return;
      const sub = share / pieces;
      for (const b of db.all("SELECT id FROM inventory_batches WHERE source_type = 'PURCHASE' AND source_id = ? AND product_id = ?", inv.id, it.product_id)) {
        db.run('UPDATE inventory_batches SET piece_cost = MAX(0, piece_cost - ?) WHERE id = ?', sub, b.id);
        for (const u of db.all('SELECT u.movement_id, u.pieces, m.ref_type, m.ref_id FROM batch_usage u JOIN stock_movements m ON m.id = u.movement_id WHERE u.batch_id = ?', b.id)) {
          const less = u.pieces * sub;
          db.run('UPDATE batch_usage SET piece_cost = MAX(0, piece_cost - ?) WHERE movement_id = ? AND batch_id = ?', sub, u.movement_id, b.id);
          db.run('UPDATE stock_movements SET cost_iqd = cost_iqd - ? WHERE id = ?', less, u.movement_id);
          if (u.ref_type === 'order') db.run('UPDATE orders SET cost_iqd = MAX(0, cost_iqd - ?) WHERE id = ?', Math.round(less * 100) / 100, u.ref_id);
        }
      }
    });
  }
  db.run('UPDATE purchase_invoices SET landed_iqd = MAX(0, landed_iqd - ?) WHERE id = ?', alloc.amount_iqd, inv.id);
  db.run('DELETE FROM landed_allocations WHERE id = ?', alloc.id);
}

// حذف حركة صندوق مع معالجة ما يرتبط بها (مثل deleteFinancialRecord بالبرنامج الحالي)
function deleteTx(db, ctx, t) {
  const link = linkOf(db, t);
  const voidOne = (x) => {
    if (!x || x.is_void) return;
    auditTx(db, ctx, x, 'DELETE', null, null);
    db.run("UPDATE cash_tx SET is_void = 1, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", ctx.user.id, x.id);
  };
  let effect = 'deleted';
  db.tx(() => {
    if (link.kind === 'transfer') {
      voidOne(t); voidOne(link.counter);
      effect = 'transfer';
    } else if (link.kind === 'settlement') {
      // حركة من تسوية مدفوعة ⇒ التسوية كلها ترجع للتدقيق (كل حركاتها تُلغى) حتى لا يبقى قيد ناقص
      const s = link.settlement;
      for (const x of db.all("SELECT * FROM cash_tx WHERE ref_type = 'settlement' AND ref_id = ? AND is_void = 0", t.ref_id)) voidOne(x);
      if (s && s.status === 'PAID') {
        db.run("UPDATE settlements SET status = 'PENDING', cash_tx_id = NULL, received_iqd = NULL, diff_iqd = 0, approved_by = NULL, approved_at = NULL WHERE id = ?", s.id);
      }
      effect = 'settlement';
    } else if (link.kind === 'customer_payment') {
      db.run('DELETE FROM customer_payments WHERE id = ?', link.row.id);
      voidOne(t);
      effect = 'customer_payment';
    } else if (link.kind === 'supplier_payment') {
      // دفعة مورد ⇒ تُحذف الدفعة كلها بمسار المشتريات (حركتها وأجور الحوالة، وترجع حالة الفواتير والذمة)
      const p = link.row;
      const txs = [p.cash_tx_id, p.fee_tx_id].filter(Boolean).map((id) => db.get('SELECT * FROM cash_tx WHERE id = ?', id)).filter(Boolean);
      // eslint-disable-next-line global-require
      const P = require('./purchases');
      if (typeof P.deleteSupplierPayment === 'function') {
        for (const x of txs) auditTx(db, ctx, x, 'DELETE', null, null);
        P.deleteSupplierPayment(db, ctx, p.id);
      } else {
        const invs = db.all('SELECT invoice_id FROM supplier_payment_invoices WHERE payment_id = ?', p.id).map((x) => x.invoice_id);
        db.run('DELETE FROM supplier_payment_invoices WHERE payment_id = ?', p.id);
        db.run('DELETE FROM supplier_payments WHERE id = ?', p.id);
        for (const id of invs) recalcPurchaseInvoice(db, id);
        for (const x of txs) voidOne(x);
      }
      effect = 'supplier_payment';
    } else if (link.kind === 'commitment_payment') {
      db.run('DELETE FROM commitment_payments WHERE id = ?', link.row.id);
      voidOne(t);
      effect = 'commitment_payment';
    } else if (link.kind === 'landed') {
      reverseLanded(db, link.row);
      voidOne(t);
      effect = 'landed';
    } else {
      voidOne(t);
    }
  });
  audit(db, ctx, 'cash.delete', 'cash_tx', t.id, { type: t.type, amount: t.amount, box: t.box_id, effect });
  return effect;
}

const pageOf = (q, dflt = 50) => {
  const limit = Math.min(Math.max(int(q.limit, dflt), 1), 500);
  const offset = Math.max(0, int(q.offset, 0));
  return { limit, offset };
};

// شروط قائمة الحركات (مشتركة بين الصفوف والمجاميع)
function movementWhere(ctx, q) {
  const where = ['t.is_void = 0'];
  const args = [];
  if (q.box_id) { where.push('t.box_id = ?'); args.push(int(q.box_id)); }
  if (q.type) {
    const types = TYPE_FILTER[q.type] || [q.type];
    where.push(`t.type IN (${types.map(() => '?').join(',')})`); args.push(...types);
  }
  if (q.currency === 'IQD' || q.currency === 'USD') { where.push('t.currency = ?'); args.push(q.currency); }
  if (q.category) { where.push('t.category = ?'); args.push(q.category); }
  if (!isAdmin(ctx)) where.push('b.is_private = 0');
  const rangeWhere = [...where];
  const rangeArgs = [...args];
  if (q.from) { rangeWhere.push('date(t.at) >= ?'); rangeArgs.push(q.from); }
  if (q.to) { rangeWhere.push('date(t.at) <= ?'); rangeArgs.push(q.to); }
  const s = str(q.search).replace(/^#/, '');
  if (s) {
    const n = int(s.replace(/[^0-9]/g, ''));
    const parts = ['t.notes LIKE ?'];
    const pa = [`%${s}%`];
    if (n) {
      parts.push('t.id = ?'); pa.push(n);
      parts.push("(t.ref_type = 'settlement' AND t.ref_id IN (SELECT id FROM settlements WHERE settlement_number = ?))"); pa.push(n);
    }
    parts.push("(t.ref_type = 'supplier' AND t.ref_id IN (SELECT id FROM suppliers WHERE name LIKE ?))"); pa.push(`%${s}%`);
    parts.push("(t.ref_type = 'customer' AND t.ref_id IN (SELECT id FROM customers WHERE name LIKE ? OR phone LIKE ?))"); pa.push(`%${s}%`, `%${s}%`);
    rangeWhere.push(`(${parts.join(' OR ')})`); rangeArgs.push(...pa);
  }
  return { where, args, rangeWhere, rangeArgs };
}

function txRow(db, t) {
  const ref = refLabel(db, t) || {};
  return {
    id: t.id,
    created_at: t.at,
    cash_account_id: t.box_id,
    cash_account_name: t.box_name,
    currency_code: t.currency,
    amount: Math.abs(t.amount),
    direction: t.amount >= 0 ? 'IN' : 'OUT',
    record_type: t.type,
    expense_category: t.category,
    note: t.notes,
    supplier_name: ref.supplier || null,
    party: ref.party || null,
    ref_type: t.ref_type,
    created_by: t.user_id,
    created_by_name: t.user_name,
    updated_at: t.updated_at,
    updated_by_name: t.updated_by_name,
    counter_tx_id: t.counter_tx_id,
  };
}

function dateAddDays(d, n) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

module.exports = (r) => {
  r.get('/api/finance/meta', () => ({ tx_types: TX_TYPES, expense_categories: EXPENSE_CATS }));

  // ===== الصناديق =====
  r.get('/api/finance/boxes', (ctx) => ({ rows: visibleBoxes(ctx) }), { perm: ['finance', 'pos', 'purchases', 'commitments'] });

  r.post('/api/finance/boxes', (ctx) => {
    const name = str(ctx.body.name);
    if (!name) throw bad('يرجى إدخال اسم الصندوق');
    if (ctx.db.get('SELECT id FROM cash_boxes WHERE name = ?', name)) throw bad('يوجد صندوق بهذا الاسم');
    const type = ['CASH', 'BANK', 'CARD', 'OTHER'].includes(ctx.body.account_type) ? ctx.body.account_type : 'CASH';
    const { id } = ctx.db.run('INSERT INTO cash_boxes (name, account_type, is_private, opening_iqd, opening_usd, notes) VALUES (?, ?, ?, ?, ?, ?)',
      name, type, ctx.body.is_private ? 1 : 0, num(ctx.body.opening_iqd), num(ctx.body.opening_usd), str(ctx.body.notes) || null);
    audit(ctx.db, ctx, 'box.create', 'box', id);
    return { id };
  }, { perm: 'admin' });

  r.put('/api/finance/boxes/:id', (ctx) => {
    const id = int(ctx.params.id);
    const cur = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ?', id);
    if (!cur) throw notFound();
    const b = ctx.body;
    const name = b.name !== undefined ? str(b.name) : cur.name;
    if (!name) throw bad('يرجى إدخال اسم الصندوق');
    if (name !== cur.name && ctx.db.get('SELECT id FROM cash_boxes WHERE name = ? AND id <> ?', name, id)) throw bad('يوجد صندوق بهذا الاسم');
    const active = b.is_active !== undefined ? (b.is_active ? 1 : 0) : (b.active !== undefined ? (b.active ? 1 : 0) : cur.active);
    ctx.db.tx(() => {
      if (b.is_default) ctx.db.run('UPDATE cash_boxes SET is_default = 0');
      ctx.db.run(`UPDATE cash_boxes SET name = ?, account_type = ?, is_private = ?, active = ?, is_default = ?, opening_iqd = ?, opening_usd = ?, notes = ? WHERE id = ?`,
        name, ['CASH', 'BANK', 'CARD', 'OTHER'].includes(b.account_type) ? b.account_type : cur.account_type,
        b.is_private !== undefined ? (b.is_private ? 1 : 0) : cur.is_private, active, b.is_default ? 1 : cur.is_default,
        b.opening_iqd !== undefined ? num(b.opening_iqd) : cur.opening_iqd, b.opening_usd !== undefined ? num(b.opening_usd) : cur.opening_usd,
        b.notes !== undefined ? (str(b.notes) || null) : cur.notes, id);
    });
    audit(ctx.db, ctx, 'box.update', 'box', id, b);
    return { ok: true };
  }, { perm: 'admin' });

  // ===== حركات الصندوق (صفحات + مجاميع + افتتاحي/ختامي للفترة) =====
  r.get('/api/finance/movements', (ctx) => {
    const q = ctx.query;
    const { limit, offset } = pageOf(q, 50);
    const w = movementWhere(ctx, q);
    const base = `FROM cash_tx t JOIN cash_boxes b ON b.id = t.box_id WHERE ${w.rangeWhere.join(' AND ')}`;
    const rows = ctx.db.all(`SELECT t.*, b.name AS box_name, u.full_name AS user_name, uu.full_name AS updated_by_name
      FROM cash_tx t JOIN cash_boxes b ON b.id = t.box_id LEFT JOIN users u ON u.id = t.user_id LEFT JOIN users uu ON uu.id = t.updated_by
      WHERE ${w.rangeWhere.join(' AND ')} ORDER BY t.at DESC, t.id DESC LIMIT ? OFFSET ?`, ...w.rangeArgs, limit, offset).map((t) => txRow(ctx.db, t));
    const tot = ctx.db.get(`SELECT COUNT(*) n,
        COALESCE(SUM(CASE WHEN t.currency='IQD' AND t.amount > 0 THEN t.amount ELSE 0 END),0) in_iqd,
        COALESCE(SUM(CASE WHEN t.currency='IQD' AND t.amount < 0 THEN -t.amount ELSE 0 END),0) out_iqd,
        COALESCE(SUM(CASE WHEN t.currency='USD' AND t.amount > 0 THEN t.amount ELSE 0 END),0) in_usd,
        COALESCE(SUM(CASE WHEN t.currency='USD' AND t.amount < 0 THEN -t.amount ELSE 0 END),0) out_usd ${base}`, ...w.rangeArgs);
    let openIqd = 0;
    let openUsd = 0;
    if (q.box_id && q.from) {
      const box = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ?', int(q.box_id));
      if (box && (!box.is_private || isAdmin(ctx))) {
        const before = (cur) => ctx.db.val('SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = ? AND is_void = 0 AND date(at) < ?', box.id, cur, q.from) || 0;
        openIqd = box.opening_iqd + before('IQD');
        openUsd = box.opening_usd + before('USD');
      }
    }
    return {
      rows,
      total_count: tot.n,
      total_in_iqd: Math.round(tot.in_iqd),
      total_out_iqd: Math.round(tot.out_iqd),
      total_in_usd: Math.round(tot.in_usd * 100) / 100,
      total_out_usd: Math.round(tot.out_usd * 100) / 100,
      opening_balance_iqd: Math.round(openIqd),
      opening_balance_usd: Math.round(openUsd * 100) / 100,
    };
  }, { perm: 'finance' });

  // آخر حركة لصندوق (نافذة التحويل)
  r.get('/api/finance/movements/last', (ctx) => {
    const box = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ?', int(ctx.query.box_id));
    if (!box || (box.is_private && !isAdmin(ctx))) return { row: null };
    const t = ctx.db.get(`SELECT t.*, b.name AS box_name, u.full_name AS user_name FROM cash_tx t JOIN cash_boxes b ON b.id = t.box_id LEFT JOIN users u ON u.id = t.user_id
      WHERE t.box_id = ? AND t.is_void = 0 ORDER BY t.at DESC, t.id DESC LIMIT 1`, box.id);
    // آخر تحويل من/إلى هذا الصندوق (لاقتراح «إلى حساب»)
    const tr = ctx.db.get(`SELECT a.id, a.at, a.currency, -a.amount AS amount, a.box_id AS from_id, c.box_id AS to_id, fb.name AS from_name, tb.name AS to_name
      FROM cash_tx a JOIN cash_tx c ON c.id = a.counter_tx_id JOIN cash_boxes fb ON fb.id = a.box_id JOIN cash_boxes tb ON tb.id = c.box_id
      WHERE a.type = 'TRANSFER_OUT' AND a.is_void = 0 AND (a.box_id = ? OR c.box_id = ?) ORDER BY a.id DESC LIMIT 1`, box.id, box.id);
    return { row: t ? txRow(ctx.db, t) : null, last_transfer: tr || null };
  }, { perm: 'finance' });

  r.get('/api/finance/movements/:id/audit', (ctx) => ({
    rows: ctx.db.all(`SELECT a.*, u.full_name AS changed_by_name FROM cash_tx_audit a LEFT JOIN users u ON u.id = a.changed_by
      WHERE a.tx_id = ? ORDER BY a.id DESC`, int(ctx.params.id)),
  }), { perm: 'finance' });

  // تعديل حركة: الأدمن كل شيء (المبلغ/الملاحظة/النوع/التصنيف/الصندوق/الموظف)، وغيره الملاحظة فقط
  r.put('/api/finance/movements/:id', (ctx) => {
    const t = ctx.db.get('SELECT * FROM cash_tx WHERE id = ? AND is_void = 0', int(ctx.params.id));
    if (!t) throw notFound('الحركة غير موجودة');
    const b = ctx.body;
    const box = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ?', t.box_id);
    if (box && box.is_private && !isAdmin(ctx)) throw bad('الصندوق الخاص للأدمن فقط');
    const note = b.note !== undefined ? (str(b.note) || null) : t.notes;
    if (!isAdmin(ctx)) {
      ctx.db.tx(() => {
        auditTx(ctx.db, ctx, t, 'UPDATE', t.amount, note);
        ctx.db.run("UPDATE cash_tx SET notes = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", note, ctx.user.id, t.id);
      });
      return { ok: true };
    }
    const link = linkOf(ctx.db, t);
    const sign = t.amount < 0 ? -1 : 1;
    const newAbs = b.amount !== undefined && b.amount !== '' ? Math.abs(num(b.amount)) : Math.abs(t.amount);
    const newAmount = sign * (t.currency === 'USD' ? Math.round(newAbs * 100) / 100 : Math.round(newAbs));
    const newBox = b.cash_account_id !== undefined && int(b.cash_account_id) ? int(b.cash_account_id) : t.box_id;
    const newType = b.record_type && b.record_type !== t.type ? b.record_type : t.type;
    const newUser = b.created_by !== undefined && int(b.created_by) ? int(b.created_by) : t.user_id;
    const newCat = newType === 'EXPENSE' ? (b.expense_category !== undefined ? (EXPENSE_CATS[b.expense_category] ? b.expense_category : 'OTHER') : t.category) : (newType === t.type ? t.category : null);
    const amountChanged = newAmount !== t.amount;
    if (newBox !== t.box_id) needBox(ctx.db, newBox);
    if (link.kind === 'settlement' && (amountChanged || newBox !== t.box_id || newType !== t.type)) throw bad('هذه حركة تسوية — عدّل التسوية من «سجلات ⇐ التسويات»');
    // دفعة مورد (مثل البرنامج الحالي): تعديل المبلغ يعدّل الدفعة نفسها وذمة المورد عبر مسار المشتريات؛ الصندوق والنوع ثابتان
    const spMain = link.kind === 'supplier_payment' && link.row.cash_tx_id === t.id;
    if (link.kind === 'supplier_payment' && (newType !== t.type || newBox !== t.box_id)) throw bad('لا يمكن تغيير صندوق أو نوع دفعة المورد — احذفها وأعد إنشاءها');
    if (link.kind === 'supplier_payment' && amountChanged && !spMain) throw bad('أجور الحوالة موزّعة على كلفة البضاعة — احذف الدفعة وأعد إنشاءها');
    if (link.kind === 'landed' && (amountChanged || newType !== t.type || newBox !== t.box_id)) throw bad('هذا مصروف موزّع على كلفة فاتورة شراء — احذفه وأعد توزيعه من المشتريات');
    if (newType !== t.type && (link.kind || !EDITABLE_TYPES.includes(newType))) throw bad('لا يمكن تغيير نوع هذه الحركة');
    const spUpdate = spMain && amountChanged ? supplierPaymentUpdater(r) : null;
    if (spMain && amountChanged && !spUpdate) throw bad('تعديل دفعة المورد غير متاح — عدّلها من المشتريات');
    ctx.db.tx(() => {
      auditTx(ctx.db, ctx, t, 'UPDATE', newAmount, note);
      if (spUpdate) spUpdate(ctx, link.row.id, { cash_amount: newAbs, notes: note });
      ctx.db.run(`UPDATE cash_tx SET amount = ?, notes = ?, box_id = ?, type = ?, category = ?, user_id = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?`,
        newAmount, note, newBox, newType, newCat, newUser, ctx.user.id, t.id);
      if (link.kind === 'transfer' && amountChanged && link.counter) {
        const c = link.counter;
        const ratio = t.amount ? Math.abs(c.amount / t.amount) : 1;
        const cAmount = (c.amount < 0 ? -1 : 1) * (c.currency === 'USD' ? Math.round(newAbs * ratio * 100) / 100 : Math.round(newAbs * ratio));
        auditTx(ctx.db, ctx, c, 'UPDATE', cAmount, c.notes);
        ctx.db.run("UPDATE cash_tx SET amount = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", cAmount, ctx.user.id, c.id);
      }
      if (link.kind === 'customer_payment') {
        const p = link.row;
        const pv = payValues(p.currency, p.rate, p.debt_currency, newAmount);
        ctx.db.run("UPDATE customer_payments SET amount_currency = ?, amount_iqd = ?, debt_amount = ?, box_id = ?, notes = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?",
          pv.cur, pv.iqd, pv.debt, newBox, b.note !== undefined ? note : p.notes, ctx.user.id, p.id);
      }
      if (link.kind === 'commitment_payment') {
        const p = link.row;
        const rate = p.currency === 'USD' && p.amount_currency ? Math.abs(p.amount_iqd / p.amount_currency) : 1;
        ctx.db.run('UPDATE commitment_payments SET amount_iqd = ?, amount_currency = ?, box_id = ? WHERE id = ?',
          Math.round(newAbs * rate), newAbs, newBox, p.id);
      }
    });
    audit(ctx.db, ctx, 'cash.update', 'cash_tx', t.id, { from: t.amount, to: newAmount, box: newBox, type: newType });
    return { ok: true };
  }, { perm: 'finance' });

  // حذف حركة (أدمن) — يرجع المبلغ للصندوق ويعالج المرتبط بها
  r.del('/api/finance/movements/:id', (ctx) => {
    const t = ctx.db.get('SELECT * FROM cash_tx WHERE id = ? AND is_void = 0', int(ctx.params.id));
    if (!t) throw notFound('الحركة غير موجودة');
    return { ok: true, effect: deleteTx(ctx.db, ctx, t) };
  }, { perm: 'admin' });

  // توافق مع المسار القديم
  r.del('/api/finance/tx/:id', (ctx) => {
    const t = ctx.db.get('SELECT * FROM cash_tx WHERE id = ? AND is_void = 0', int(ctx.params.id));
    if (!t) throw notFound();
    return { ok: true, effect: deleteTx(ctx.db, ctx, t) };
  }, { perm: 'admin' });

  // ما الذي يُحذف مع الحركة (لرسالة التأكيد)
  r.get('/api/finance/movements/:id/link', (ctx) => {
    const t = ctx.db.get('SELECT * FROM cash_tx WHERE id = ?', int(ctx.params.id));
    if (!t) throw notFound();
    const l = linkOf(ctx.db, t);
    const out = { kind: l.kind };
    if (l.kind === 'settlement' && l.settlement) out.settlement_number = l.settlement.settlement_number;
    if (l.kind === 'transfer' && l.counter) out.counter_box = ctx.db.val('SELECT name FROM cash_boxes WHERE id = ?', l.counter.box_id);
    return out;
  }, { perm: 'finance' });

  r.post('/api/finance/deposit', (ctx) => {
    const b = ctx.body;
    needUsableBox(ctx, b.box_id); // الخاص: الموظف يحوّل إليه فقط
    const amount = Math.abs(num(b.amount));
    if (!amount) throw bad('أدخل المبلغ');
    const id = addTx(ctx.db, ctx, {
      box_id: int(b.box_id), currency: b.currency === 'USD' ? 'USD' : 'IQD', amount, type: 'DEPOSIT', notes: str(b.notes),
    });
    audit(ctx.db, ctx, 'cash.deposit', 'cash_tx', id, b);
    return { id };
  }, { perm: 'finance.cash' });

  r.post('/api/finance/withdraw', (ctx) => {
    const b = ctx.body;
    needUsableBox(ctx, b.box_id); // الخاص: الموظف يحوّل إليه فقط
    const amount = Math.abs(num(b.amount));
    if (!amount) throw bad('أدخل المبلغ');
    const id = addTx(ctx.db, ctx, {
      box_id: int(b.box_id), currency: b.currency === 'USD' ? 'USD' : 'IQD', amount: -amount, type: 'WITHDRAW', notes: str(b.notes),
    });
    audit(ctx.db, ctx, 'cash.withdraw', 'cash_tx', id, b);
    return { id };
  }, { perm: 'finance.cash' });

  r.post('/api/finance/expense', (ctx) => {
    const b = ctx.body;
    needUsableBox(ctx, b.box_id);
    const amount = Math.abs(num(b.amount));
    if (!amount) throw bad('أدخل المبلغ');
    const cat = EXPENSE_CATS[b.category] ? b.category : 'OTHER';
    const id = addTx(ctx.db, ctx, {
      box_id: int(b.box_id), currency: b.currency === 'USD' ? 'USD' : 'IQD', amount: -amount, type: 'EXPENSE', category: cat, notes: str(b.notes), at: b.date ? `${b.date} 12:00:00` : null,
    });
    audit(ctx.db, ctx, 'cash.expense', 'cash_tx', id, b);
    return { id };
  }, { perm: 'finance' });

  // تحويل بين الصناديق (وبين العملات بسعر)
  r.post('/api/finance/transfer', (ctx) => {
    const b = ctx.body;
    needUsableBox(ctx, b.from_box_id);
    needBox(ctx.db, b.to_box_id);
    const fromCur = b.currency === 'USD' ? 'USD' : 'IQD';
    const toCur = b.to_currency === 'USD' || b.to_currency === 'IQD' ? b.to_currency : fromCur;
    if (int(b.from_box_id) === int(b.to_box_id) && fromCur === toCur) throw bad('لا يمكن التحويل لنفس الحساب');
    const amount = Math.abs(num(b.amount));
    if (!amount) throw bad('أدخل المبلغ');
    const rate = num(b.rate) || num(getSetting(ctx.db, 'usd_rate', '1500'));
    let toAmount = amount;
    if (fromCur !== toCur) toAmount = fromCur === 'USD' ? amount * rate : amount / rate;
    const type = fromCur !== toCur && int(b.from_box_id) === int(b.to_box_id) ? 'EXCHANGE' : null;
    const ids = ctx.db.tx(() => {
      const a = addTx(ctx.db, ctx, {
        box_id: int(b.from_box_id), currency: fromCur, amount: -amount, type: type || 'TRANSFER_OUT', notes: str(b.notes),
      });
      const c = addTx(ctx.db, ctx, {
        box_id: int(b.to_box_id), currency: toCur, amount: Math.round(toAmount * 100) / 100, type: type || 'TRANSFER_IN', counter_tx_id: a, notes: str(b.notes),
      });
      ctx.db.run('UPDATE cash_tx SET counter_tx_id = ? WHERE id = ?', c, a);
      return [a, c];
    });
    audit(ctx.db, ctx, 'cash.transfer', 'cash_tx', ids[0], b);
    return { ids };
  }, { perm: 'finance' });

  // صرف عملات داخل صندوق واحد (السعر دائماً 1 دولار = X دينار، والناتج قابل للتعديل)
  r.post('/api/finance/exchange', (ctx) => {
    const b = ctx.body;
    const box = needUsableBox(ctx, b.box_id);
    const from = b.from_currency === 'IQD' ? 'IQD' : 'USD';
    const to = from === 'USD' ? 'IQD' : 'USD';
    const fromAmount = Math.abs(num(b.from_amount));
    const rate = num(b.rate);
    if (!fromAmount || rate <= 0) throw bad('يرجى ملء جميع الحقول بشكل صحيح');
    let toAmount = b.to_amount !== undefined && b.to_amount !== null && b.to_amount !== '' ? Math.abs(num(b.to_amount))
      : (from === 'USD' ? fromAmount * rate : fromAmount / rate);
    toAmount = to === 'IQD' ? Math.round(toAmount) : Math.round(toAmount * 100) / 100;
    const label = str(b.notes) || `صرف عملات: ${fromAmount.toLocaleString('en-US')} ${from} ⇐ ${toAmount.toLocaleString('en-US')} ${to} (سعر ${rate.toLocaleString('en-US')})`;
    const ids = ctx.db.tx(() => {
      const a = addTx(ctx.db, ctx, {
        box_id: box.id, currency: from, amount: -fromAmount, type: 'EXCHANGE', notes: label,
      });
      const c = addTx(ctx.db, ctx, {
        box_id: box.id, currency: to, amount: toAmount, type: 'EXCHANGE', counter_tx_id: a, notes: label,
      });
      ctx.db.run('UPDATE cash_tx SET counter_tx_id = ? WHERE id = ?', c, a);
      return [a, c];
    });
    audit(ctx.db, ctx, 'cash.exchange', 'cash_tx', ids[0], { from, fromAmount, to, toAmount, rate });
    return { ids, to_amount: toAmount };
  }, { perm: 'finance' });

  // تسديد تاجر من المالية (نفس مسار دفعات المشتريات: التطبيق على الفواتير، ذمة المورد، أجور الحوالة)
  r.post('/api/finance/supplier-payment', (ctx) => {
    const b = ctx.body;
    const sid = int(b.supplier_id);
    if (!sid) throw bad('اختر التاجر');
    needUsableBox(ctx, b.box_id);
    const amount = Math.abs(num(b.amount));
    if (!amount) throw bad('أدخل المبلغ');
    // eslint-disable-next-line global-require
    const P = require('./purchases');
    if (typeof P.createSupplierPayment !== 'function') throw bad('تسديد التاجر غير متاح بهذه النسخة');
    return P.createSupplierPayment(ctx, sid, {
      amount, currency: b.currency === 'USD' ? 'USD' : 'IQD', box_id: int(b.box_id), notes: str(b.notes) || undefined,
    });
  }, { perm: ['finance', 'purchases'] });

  // ===== التحويلات (سجلات) =====
  r.get('/api/finance/transfers', (ctx) => {
    const { limit, offset } = pageOf(ctx.query, 50);
    const priv = isAdmin(ctx) ? '' : 'AND fb.is_private = 0';
    const base = `FROM cash_tx a JOIN cash_tx c ON c.id = a.counter_tx_id JOIN cash_boxes fb ON fb.id = a.box_id JOIN cash_boxes tb ON tb.id = c.box_id
      WHERE a.type = 'TRANSFER_OUT' AND a.is_void = 0 ${priv}`;
    return {
      rows: ctx.db.all(`SELECT a.id, a.id AS transfer_number, a.at AS created_at, fb.name AS from_account_name, tb.name AS to_account_name,
          -a.amount AS amount, a.currency AS currency_code, c.amount AS to_amount, c.currency AS to_currency, a.notes AS note ${base}
        ORDER BY a.id DESC LIMIT ? OFFSET ?`, limit, offset),
      total: ctx.db.val(`SELECT COUNT(*) ${base}`),
    };
  }, { perm: 'finance' });

  r.put('/api/finance/transfers/:id', (ctx) => {
    const a = ctx.db.get("SELECT * FROM cash_tx WHERE id = ? AND type = 'TRANSFER_OUT' AND is_void = 0", int(ctx.params.id));
    if (!a) throw notFound('التحويل غير موجود');
    const c = ctx.db.get('SELECT * FROM cash_tx WHERE id = ?', a.counter_tx_id);
    const v = num(ctx.body.amount);
    if (!v) throw bad('أدخل المبلغ');
    const note = ctx.body.note !== undefined ? (str(ctx.body.note) || null) : a.notes;
    const ratio = c && a.amount ? Math.abs(c.amount / a.amount) : 1;
    ctx.db.tx(() => {
      // سالب = عكس الاتجاه (مثل «قيم موجبة أو سالبة» بالبرنامج الحالي)
      const outAmt = a.currency === 'USD' ? -Math.round(v * 100) / 100 : -Math.round(v);
      auditTx(ctx.db, ctx, a, 'UPDATE', outAmt, note);
      ctx.db.run("UPDATE cash_tx SET amount = ?, notes = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", outAmt, note, ctx.user.id, a.id);
      if (c) {
        const inAmt = c.currency === 'USD' ? Math.round(v * ratio * 100) / 100 : Math.round(v * ratio);
        auditTx(ctx.db, ctx, c, 'UPDATE', inAmt, note);
        ctx.db.run("UPDATE cash_tx SET amount = ?, notes = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", inAmt, note, ctx.user.id, c.id);
      }
    });
    audit(ctx.db, ctx, 'cash.transfer.update', 'cash_tx', a.id, { from: -a.amount, to: v });
    return { ok: true };
  }, { perm: 'finance' });

  r.del('/api/finance/transfers/:id', (ctx) => {
    const a = ctx.db.get("SELECT * FROM cash_tx WHERE id = ? AND type = 'TRANSFER_OUT' AND is_void = 0", int(ctx.params.id));
    if (!a) throw notFound('التحويل غير موجود');
    deleteTx(ctx.db, ctx, a);
    return { ok: true };
  }, { perm: 'admin' });

  // ===== سندات القبض (دفعات زبائن نقطة البيع) =====
  r.get('/api/finance/receipts', (ctx) => {
    const { limit, offset } = pageOf(ctx.query, 50);
    const base = 'FROM customer_payments p JOIN customers c ON c.id = p.customer_id LEFT JOIN cash_boxes b ON b.id = p.box_id WHERE p.is_waiver = 0';
    return {
      rows: ctx.db.all(`SELECT p.id, p.id AS receipt_number, p.at AS created_at, COALESCE(NULLIF(c.name,''), c.phone) AS customer_name, b.name AS cash_account_name,
          p.amount_iqd, p.currency, p.amount_currency, p.rate, p.debt_currency, p.debt_amount, p.notes AS note, p.cash_tx_id, CASE WHEN p.amount_iqd < 0 THEN 1 ELSE 0 END AS is_refund
        ${base} ORDER BY p.id DESC LIMIT ? OFFSET ?`, limit, offset),
      total: ctx.db.val(`SELECT COUNT(*) ${base}`),
    };
  }, { perm: 'finance' });

  // ===== الأرصدة اليومية (رصيد آخر اليوم لكل صندوق) =====
  r.get('/api/finance/daily-balances', (ctx) => {
    const days = Math.min(Math.max(int(ctx.query.days, 30), 1), 400);
    const boxes = ctx.db.all(`SELECT id, name, active, opening_iqd, opening_usd, is_private FROM cash_boxes ${isAdmin(ctx) ? '' : 'WHERE is_private = 0'} ORDER BY id`);
    const sel = ctx.query.box_id && ctx.query.box_id !== 'all' ? int(ctx.query.box_id) : null;
    const last = today();
    const first = dateAddDays(last, -(days - 1));
    const out = [];
    const bal = {};
    const balUsd = {};
    for (const b of boxes) {
      bal[b.id] = b.opening_iqd + (ctx.db.val("SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = 'IQD' AND is_void = 0 AND date(at) < ?", b.id, first) || 0);
      balUsd[b.id] = b.opening_usd + (ctx.db.val("SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = 'USD' AND is_void = 0 AND date(at) < ?", b.id, first) || 0);
    }
    const sums = ctx.db.all(`SELECT box_id, currency, date(at) d, SUM(amount) s FROM cash_tx WHERE is_void = 0 AND date(at) BETWEEN ? AND ? GROUP BY box_id, currency, date(at)`, first, last);
    const byDay = new Map();
    for (const s of sums) {
      if (!byDay.has(s.d)) byDay.set(s.d, []);
      byDay.get(s.d).push(s);
    }
    for (let d = first; d <= last; d = dateAddDays(d, 1)) {
      for (const s of byDay.get(d) || []) {
        if (bal[s.box_id] === undefined) continue;
        if (s.currency === 'USD') balUsd[s.box_id] += s.s; else bal[s.box_id] += s.s;
      }
      const balances = {};
      const balancesUsd = {};
      let total = 0;
      let totalUsd = 0;
      for (const b of boxes) {
        if (sel && b.id !== sel) continue;
        balances[b.id] = Math.round(bal[b.id]);
        balancesUsd[b.id] = Math.round(balUsd[b.id] * 100) / 100;
        total += bal[b.id];
        totalUsd += balUsd[b.id];
      }
      out.push({
        day: d, balances, balances_usd: balancesUsd, total: Math.round(total), total_usd: Math.round(totalUsd * 100) / 100,
      });
    }
    return {
      accounts: boxes.map((b) => ({ id: b.id, name: b.name, is_active: !!b.active })),
      days: out.reverse(),
    };
  }, { perm: 'finance' });

  // ===== سجلات بصفحات: تغيير الأسعار، الخصومات، البيع بأقل من الكلفة، تعديلات الحركات =====
  r.get('/api/finance/logs/:kind', (ctx) => {
    const { limit, offset } = pageOf(ctx.query, 50);
    const db = ctx.db;
    if (ctx.params.kind === 'prices') {
      const base = `FROM product_price_history h JOIN products p ON p.id = h.product_id LEFT JOIN users u ON u.id = h.user_id
        WHERE (h.old_sell IS NULL OR h.old_sell <> h.new_sell OR COALESCE(h.old_unit,0) <> COALESCE(h.new_unit,0))`;
      return {
        rows: db.all(`SELECT h.id, h.changed_at AS created_at, p.name AS product_name, p.sku AS product_sku, COALESCE(h.old_sell, 0) AS old_sell_price_iqd, COALESCE(h.new_sell, 0) AS new_sell_price_iqd,
            COALESCE(h.old_unit, 0) AS old_unit_price_iqd, COALESCE(h.new_unit, 0) AS new_unit_price_iqd, u.full_name AS changed_by_name ${base} ORDER BY h.id DESC LIMIT ? OFFSET ?`, limit, offset),
        total: db.val(`SELECT COUNT(*) ${base}`),
      };
    }
    if (ctx.params.kind === 'discounts') {
      const base = "FROM orders o LEFT JOIN users u ON u.id = o.created_by WHERE o.discount_iqd > 0 AND o.status <> 'CANCELLED'";
      return {
        rows: db.all(`SELECT o.id, o.created_at, o.order_code, COALESCE(NULLIF(o.cust_name,''), o.phone) AS customer_name, o.product_name, o.sku AS product_sku,
            CASE WHEN o.is_piece_sale = 1 THEN o.total_pieces ELSE o.qty END AS qty, o.unit_price_iqd, o.subtotal_iqd, o.discount_iqd, o.total_iqd,
            u.full_name AS created_by_name ${base} ORDER BY o.id DESC LIMIT ? OFFSET ?`, limit, offset),
        total: db.val(`SELECT COUNT(*) ${base}`),
      };
    }
    if (ctx.params.kind === 'below-cost') {
      const loss = "(o.cost_iqd - o.total_iqd)";
      const base = `FROM orders o LEFT JOIN users u ON u.id = o.created_by WHERE o.status <> 'CANCELLED' AND ${loss} > 0`;
      const rows = db.all(`SELECT o.id, o.created_at, o.order_code, o.status, COALESCE(NULLIF(o.cust_name,''), o.phone) AS customer_name, o.product_name, o.sku AS product_sku,
          CASE WHEN o.is_piece_sale = 1 THEN o.total_pieces ELSE o.qty END AS qty, o.cost_iqd, o.unit_price_iqd, ${loss} AS total_loss, u.full_name AS created_by_name
        ${base} ORDER BY o.id DESC LIMIT ? OFFSET ?`, limit, offset);
      rows.forEach((x) => {
        const q = Math.max(1, Number(x.qty) || 1);
        x.cost_iqd_snapshot = Math.round(x.cost_iqd / q);
        x.loss_per_unit = Math.round(x.total_loss / q);
        x.total_loss = Math.round(x.total_loss);
      });
      if (!can(ctx, 'orders.costs')) rows.forEach((x) => { delete x.cost_iqd; delete x.cost_iqd_snapshot; });
      return { rows, total: db.val(`SELECT COUNT(*) ${base}`) };
    }
    if (ctx.params.kind === 'audit') {
      const base = 'FROM cash_tx_audit a LEFT JOIN cash_boxes b ON b.id = a.box_id LEFT JOIN users u ON u.id = a.changed_by';
      return {
        rows: db.all(`SELECT a.id, a.tx_id, a.action, a.type AS record_type, a.currency, a.old_amount, a.new_amount, a.old_note, a.new_note, a.changed_at,
            b.name AS account_name, u.full_name AS changed_by_name ${base} ORDER BY a.id DESC LIMIT ? OFFSET ?`, limit, offset),
        total: db.val(`SELECT COUNT(*) ${base}`),
      };
    }
    throw notFound();
  }, { perm: 'finance' });

  // ===== قائمة حركات قديمة (توافق) =====
  r.get('/api/finance/tx', (ctx) => {
    const q = ctx.query;
    const w = movementWhere(ctx, { ...q, search: '' });
    const rows = ctx.db.all(`SELECT t.*, b.name AS box_name, u.full_name AS user_name FROM cash_tx t JOIN cash_boxes b ON b.id = t.box_id LEFT JOIN users u ON u.id = t.user_id
      WHERE ${w.rangeWhere.join(' AND ')} ORDER BY t.at DESC, t.id DESC LIMIT 2000`, ...w.rangeArgs);
    return { rows };
  }, { perm: 'finance' });
};

module.exports.boxBalances = boxBalances;
module.exports.TX_TYPES = TX_TYPES;
module.exports.EXPENSE_CATS = EXPENSE_CATS;
module.exports.deleteTx = deleteTx;
