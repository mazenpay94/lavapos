// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// المخزون مثل البرنامج الحالي: الأرصدة (كارتون + قطع مفتوحة) وتدفق المخزون، السجل (الحركات، حركات القطع، سجل الاستلام، تتبع FIFO)،
// استلام البضائع (مع مصروف النقل والتوصيل المجاني والترحيل الإجباري)، التسويات الموافق عليها مع التراجع، والمخازن
const { bad, notFound } = require('../http');
const {
  int, num, str, audit, paging,
} = require('../lib/util');
const { can } = require('../auth');
const stock = require('../lib/stock');
const landed = require('../lib/landed');

const pack = (p) => Math.max(1, Number(p) || 1);
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
// صافي الصرف (بيع − إلغاء/مرتجع) لحساب «ينفد خلال»
const SALE_TYPES = "('SALE','POS','CANCEL','RETURN','POS_RETURN')";

function purchasesModule() {
  // eslint-disable-next-line global-require
  return require('./purchases');
}

// ===== الأرصدة (نفس حقول /stock/balance عنده) =====
function balanceRows(ctx, q) {
  const where = ['p.is_archived = 0'];
  const args = [];
  if (q.warehouse_id) { where.push('b.warehouse_id = ?'); args.push(int(q.warehouse_id)); }
  if (q.product_id) { where.push('b.product_id = ?'); args.push(int(q.product_id)); }
  if (q.exclude_zero === '1' || q.exclude_zero === 'true') where.push('(b.cartons <> 0 OR b.loose_pieces <> 0)');
  const rows = ctx.db.all(`SELECT b.product_id, b.warehouse_id, w.name AS warehouse_name, p.name AS product_name, p.sku, p.alt_code, p.pack_size,
      p.unit_cost_currency, p.cost_iqd, p.is_active, b.cartons, b.loose_pieces,
      COALESCE(f.pieces, 0) AS fifo_pieces, COALESCE(f.value, 0) AS fifo_value, COALESCE(f.pos_pieces, 0) AS pos_pieces,
      m.last_at, COALESCE(o.out_pieces, 0) AS out30_pieces
    FROM stock_balance b
    JOIN products p ON p.id = b.product_id
    JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN (SELECT product_id, warehouse_id, SUM(qty_left) pieces, SUM(CASE WHEN qty_left > 0 THEN qty_left * piece_cost ELSE 0 END) value,
                      SUM(CASE WHEN qty_left > 0 THEN qty_left ELSE 0 END) pos_pieces
               FROM inventory_batches GROUP BY product_id, warehouse_id) f ON f.product_id = b.product_id AND f.warehouse_id = b.warehouse_id
    LEFT JOIN (SELECT product_id, warehouse_id, MAX(at) last_at FROM stock_movements GROUP BY product_id, warehouse_id) m
      ON m.product_id = b.product_id AND m.warehouse_id = b.warehouse_id
    LEFT JOIN (SELECT product_id, warehouse_id, -SUM(qty_pieces) out_pieces FROM stock_movements
               WHERE at >= datetime('now','localtime','-30 days') AND type IN ${SALE_TYPES} GROUP BY product_id, warehouse_id) o
      ON o.product_id = b.product_id AND o.warehouse_id = b.warehouse_id
    WHERE ${where.join(' AND ')}
    ORDER BY p.name`, ...args);
  const costs = can(ctx, 'orders.costs');
  return rows.map((x) => {
    const pk = pack(x.pack_size);
    const totalPieces = x.cartons * pk + x.loose_pieces;
    const out30 = Math.max(0, x.out30_pieces);
    const perDay = out30 / 30;
    const cartonCost = x.pos_pieces > 0 ? Math.round((x.fifo_value / x.pos_pieces) * pk) : Math.round(x.cost_iqd || 0);
    return {
      product_id: x.product_id,
      warehouse_id: x.warehouse_id,
      warehouse_name: x.warehouse_name,
      product_name: x.product_name,
      sku: x.sku,
      alt_code: x.alt_code,
      pack_size: pk,
      is_active: !!x.is_active,
      balance: x.cartons,
      pieces_remaining: x.loose_pieces ? x.loose_pieces : null,
      fifo_qty: r2((x.fifo_pieces - x.loose_pieces) / pk),
      unit_cost_currency: x.unit_cost_currency,
      carton_cost_iqd: costs ? cartonCost : null,
      total_cost_iqd: costs ? Math.round(x.fifo_value) : null,
      last_movement_date: x.last_at,
      out_30d: r2(out30 / pk),
      days_left: perDay > 0 && totalPieces > 0 ? Math.ceil(totalPieces / perDay) : null,
    };
  });
}

// ===== الاستلام =====
// النقل المدفوع لفاتورة = المصاريف الموزَّعة (نقل) + مصاريف نقل مسجّلة بانتظار اكتمال الاستلام
const TRANSPORT_PAID = `(COALESCE((SELECT SUM(la.amount_iqd) FROM landed_allocations la WHERE la.invoice_id = i.id AND la.category = 'TRANSPORT'), 0)
  + COALESCE((SELECT SUM(t.amount_iqd) FROM purchase_transport t JOIN cash_tx c ON c.id = t.cash_tx_id AND c.is_void = 0
              WHERE t.invoice_id = i.id AND t.applied = 0), 0))`;

function receiptInvoices(db, { search, ids, includeReceived } = {}) {
  const where = ["i.status = 'CONFIRMED'", 'i.is_deleted = 0'];
  const args = [];
  if (ids) { where.push(`i.id IN (${ids.map(() => '?').join(',')})`); args.push(...ids); } else where.push('i.pending_archived = 0');
  if (search) {
    where.push("(CAST(i.invoice_number AS TEXT) LIKE ? OR s.name LIKE ? OR COALESCE(i.receipt_code,'') LIKE ?)");
    const s = `%${search}%`;
    args.push(s, s, s);
  }
  const rows = db.all(`SELECT i.id, i.invoice_number, i.supplier_id, s.name AS supplier_name, s.code AS supplier_code, i.status, i.receipt_status, i.receipt_code,
      i.payment_status, i.total_iqd, i.total_usd, i.target_warehouse_id, tw.name AS target_warehouse_name, COALESCE(i.invoice_date, i.created_at) AS created_at,
      i.created_at AS created_ts, i.confirmed_at, i.printed_at, i.transport_free AS inv_free, s.transport_exempt,
      ${TRANSPORT_PAID} AS transport_paid
    FROM purchase_invoices i JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN warehouses tw ON tw.id = i.target_warehouse_id
    WHERE ${where.join(' AND ')} ORDER BY i.id DESC`, ...args);
  if (!rows.length) return [];
  const items = db.all(`SELECT it.invoice_id, it.id, it.product_id, p.name AS product_name, p.sku AS product_sku, p.alt_code AS product_alt_code,
      it.qty, it.qty_received, it.is_pieces, it.pack_size, it.currency, it.unit_cost
    FROM purchase_invoice_items it JOIN products p ON p.id = it.product_id
    WHERE it.invoice_id IN (${rows.map(() => '?').join(',')}) ORDER BY it.id`, ...rows.map((x) => x.id));
  const byInv = new Map();
  for (const it of items) {
    if (!byInv.has(it.invoice_id)) byInv.set(it.invoice_id, []);
    byInv.get(it.invoice_id).push({
      id: it.id,
      product_id: it.product_id,
      product_name: it.product_name,
      product_sku: it.product_sku,
      product_alt_code: it.product_alt_code,
      qty: it.qty,
      qty_received: it.qty_received,
      qty_remaining: Math.max(0, it.qty - it.qty_received),
      is_piece_purchase: !!it.is_pieces,
      pieces_qty: it.is_pieces ? it.qty : 0,
      pack_size: pack(it.pack_size),
    });
  }
  const out = [];
  for (const r of rows) {
    const its = byInv.get(r.id) || [];
    const paid = Math.round(r.transport_paid || 0);
    const free = !!(r.inv_free || r.transport_exempt);
    const hasTransport = free || paid > 0;
    // نفس قاعدته: الفاتورة تبقى بالقائمة بعد اكتمال الاستلام لغاية ما يتسجّل النقل (أو مجاني/معفى)
    if (!ids && !includeReceived && r.receipt_status === 'RECEIVED' && hasTransport) continue;
    out.push({
      id: r.id,
      invoice_number: r.invoice_number,
      supplier_id: r.supplier_id,
      supplier_name: r.supplier_name,
      supplier_code: r.supplier_code,
      status: r.status,
      receipt_status: r.receipt_status,
      receipt_code: r.receipt_code,
      payment_status: r.payment_status,
      total_iqd: r.total_iqd,
      total_usd: r.total_usd,
      target_warehouse_id: r.target_warehouse_id,
      target_warehouse_name: r.target_warehouse_name,
      created_at: r.created_at,
      confirmed_at: r.confirmed_at || r.created_ts,
      printed_at: r.printed_at,
      total_qty: its.reduce((s, it) => s + it.qty, 0),
      total_qty_received: its.reduce((s, it) => s + it.qty_received, 0),
      total_cartons: its.reduce((s, it) => s + (it.is_piece_purchase ? 0 : it.qty), 0),
      products_count: new Set(its.map((it) => it.product_id)).size,
      has_transport_expense: hasTransport,
      transport_free: free,
      supplier_transport_exempt: !!r.transport_exempt,
      transport_paid: paid,
      items: its,
    });
  }
  return out;
}

// مصاريف النقل المسجّلة قبل اكتمال الاستلام ⇒ تُوزَّع على كلفة بضاعة الفاتورة
function applyPendingTransport(db, ctx, invoiceId) {
  const received = db.val('SELECT COALESCE(SUM(qty_received), 0) FROM purchase_invoice_items WHERE invoice_id = ?', invoiceId);
  if (!(received > 0)) return 0;
  let n = 0;
  const rows = db.all(`SELECT t.* FROM purchase_transport t JOIN cash_tx c ON c.id = t.cash_tx_id AND c.is_void = 0
    WHERE t.invoice_id = ? AND t.applied = 0 ORDER BY t.id`, invoiceId);
  for (const t of rows) {
    const res = landed.allocateLanded(db, ctx, invoiceId, {
      amount: t.amount_iqd, currency: 'IQD', basis: 'CARTONS', category: 'TRANSPORT', no_cash: true, cash_tx_id: t.cash_tx_id, notes: t.note,
    });
    db.run('UPDATE purchase_transport SET applied = 1, allocation_id = ? WHERE id = ?', res.allocation_id, t.id);
    n += 1;
  }
  return n;
}

// سجل/تاريخ الاستلامات (الاستلامات الموجبة فقط — قيود العكس من تعديل الفاتورة لا تظهر)
function receiptRows(db, { invoiceId, search, limit, offset }) {
  const where = ['1 = 1'];
  const args = [];
  if (invoiceId) { where.push('r.invoice_id = ?'); args.push(invoiceId); }
  if (search) {
    where.push(`(CAST(i.invoice_number AS TEXT) LIKE ? OR s.name LIKE ? OR EXISTS (SELECT 1 FROM purchase_receipt_items x JOIN products xp ON xp.id = x.product_id
      WHERE x.receipt_id = r.id AND (xp.name LIKE ? OR xp.sku LIKE ? OR COALESCE(xp.alt_code,'') LIKE ?)))`);
    const s = `%${search}%`;
    args.push(s, s, s, s, s);
  }
  const base = `FROM purchase_receipts r JOIN purchase_invoices i ON i.id = r.invoice_id JOIN suppliers s ON s.id = i.supplier_id
    LEFT JOIN warehouses w ON w.id = r.warehouse_id LEFT JOIN users u ON u.id = r.user_id
    WHERE ${where.join(' AND ')} AND (SELECT COALESCE(SUM(qty), 0) FROM purchase_receipt_items WHERE receipt_id = r.id) > 0`;
  const total = db.val(`SELECT COUNT(*) ${base}`, ...args);
  const rows = db.all(`SELECT r.id, r.invoice_id, r.warehouse_id, w.name AS warehouse_name, r.at AS received_at, r.notes AS note, u.full_name AS received_by_name,
      i.invoice_number, s.name AS supplier_name, (i.transport_free OR s.transport_exempt) AS transport_free, ${TRANSPORT_PAID} AS transport_paid,
      (SELECT COUNT(DISTINCT product_id) FROM purchase_receipt_items WHERE receipt_id = r.id) AS products_count,
      (SELECT COALESCE(SUM(qty), 0) FROM purchase_receipt_items WHERE receipt_id = r.id) AS total_qty_received
    ${base} ORDER BY r.id DESC ${limit ? 'LIMIT ? OFFSET ?' : ''}`, ...args, ...(limit ? [limit, offset || 0] : []));
  if (rows.length) {
    const its = db.all(`SELECT ri.receipt_id, p.name AS product_name, p.sku AS product_sku, p.alt_code AS product_alt_code, ri.qty AS qty_received
      FROM purchase_receipt_items ri JOIN products p ON p.id = ri.product_id WHERE ri.receipt_id IN (${rows.map(() => '?').join(',')})`, ...rows.map((x) => x.id));
    for (const r of rows) {
      r.items = its.filter((x) => x.receipt_id === r.id);
      r.transport_free = !!r.transport_free;
      r.transport_paid = Math.round(r.transport_paid || 0);
    }
  }
  return { rows, total };
}

// ===== التسويات الموافق عليها =====
function settlementSource(note) {
  return note || null;
}

module.exports = (r) => {
  // ---------- الأرصدة ----------
  r.get('/api/inventory/balance', (ctx) => ({ rows: balanceRows(ctx, ctx.query) }), { perm: 'inventory.view' });

  // تدفق المخزون لمادة بمخزن (آخر N يوم)
  r.get('/api/inventory/flow', (ctx) => {
    const pid = int(ctx.query.product_id);
    const wid = int(ctx.query.warehouse_id);
    const days = Math.min(Math.max(int(ctx.query.days, 30), 1), 365);
    const p = ctx.db.get('SELECT id, pack_size FROM products WHERE id = ?', pid);
    if (!p || !wid) throw bad('اختر المادة والمخزن');
    const pk = pack(p.pack_size);
    const rows = ctx.db.all(`SELECT date(at) d, SUM(CASE WHEN qty_pieces > 0 THEN qty_pieces ELSE 0 END) inp, SUM(CASE WHEN qty_pieces < 0 THEN -qty_pieces ELSE 0 END) outp
      FROM stock_movements WHERE product_id = ? AND warehouse_id = ? AND at >= datetime('now','localtime', ?) GROUP BY d ORDER BY d`, pid, wid, `-${days} days`);
    const bal = ctx.db.get('SELECT cartons, loose_pieces FROM stock_balance WHERE product_id = ? AND warehouse_id = ?', pid, wid) || { cartons: 0, loose_pieces: 0 };
    const salesOut = Math.max(0, ctx.db.val(`SELECT -COALESCE(SUM(qty_pieces), 0) FROM stock_movements WHERE product_id = ? AND warehouse_id = ?
      AND at >= datetime('now','localtime', ?) AND type IN ${SALE_TYPES}`, pid, wid, `-${days} days`) || 0);
    const outDays = rows.map((x) => ({ d: x.d, in: r2(x.inp / pk), out: r2(x.outp / pk) }));
    const balance = r2(bal.cartons + bal.loose_pieces / pk);
    const outRate = r2(salesOut / pk / days);
    return {
      days: outDays,
      balance,
      net: r2(outDays.reduce((s, x) => s + x.in - x.out, 0)),
      out_rate: outRate,
      days_left: outRate > 0 && balance > 0 ? Math.ceil(balance / outRate) : null,
    };
  }, { perm: 'inventory.view' });

  // المنتجات (لنوافذ التسوية والتحويل)
  r.get('/api/inventory/products', (ctx) => ({
    rows: ctx.db.all('SELECT id, name, sku, alt_code, pack_size, is_active FROM products WHERE is_archived = 0 ORDER BY name')
      .map((x) => ({ ...x, pack_size: pack(x.pack_size), is_active: !!x.is_active })),
  }), { perm: 'inventory.view' });

  // ---------- السجل ----------
  // الحركات (بالكراتين) — مثل «الحركات» عنده: الفترة + الصفحات + الدخول/الخروج/الصافي
  r.get('/api/inventory/moves', (ctx) => {
    const q = ctx.query;
    const where = ['m.cartons_delta <> 0'];
    const args = [];
    if (q.warehouse_id) { where.push('m.warehouse_id = ?'); args.push(int(q.warehouse_id)); }
    if (q.from) { where.push('date(m.at) >= ?'); args.push(str(q.from).slice(0, 10)); }
    if (q.search) { where.push('(p.name LIKE ? OR p.sku LIKE ? OR COALESCE(p.alt_code,\'\') LIKE ?)'); const s = `%${str(q.search)}%`; args.push(s, s, s); }
    const w = `WHERE ${where.join(' AND ')}`;
    const limit = Math.min(Math.max(int(q.limit, 50), 1), 500);
    const offset = Math.max(0, int(q.offset, 0));
    const sums = ctx.db.get(`SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN m.cartons_delta > 0 THEN m.cartons_delta ELSE 0 END), 0) qin,
        COALESCE(SUM(CASE WHEN m.cartons_delta < 0 THEN m.cartons_delta ELSE 0 END), 0) qout
      FROM stock_movements m JOIN products p ON p.id = m.product_id ${w}`, ...args);
    const rows = ctx.db.all(`SELECT m.id, m.at AS created_at, m.type AS movement_type, m.cartons_delta AS qty_change, m.notes AS note,
        p.name AS product_name, p.sku, w.name AS warehouse_name,
        CASE WHEN m.ref_type = 'order' THEN (SELECT order_code FROM orders WHERE id = m.ref_id) END AS order_code
      FROM stock_movements m JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id
      ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    return {
      rows, total_count: sums.n, qty_in: sums.qin, qty_out: sums.qout, net_qty: sums.qin + sums.qout,
    };
  }, { perm: 'inventory.view' });

  // حركات القطع: كل حركة غيّرت القطع المفتوحة، مع الرصيد قبل/بعد
  r.get('/api/inventory/piece-moves', (ctx) => {
    const q = ctx.query;
    const where = ['x.loose_delta <> 0'];
    const args = [];
    if (q.warehouse_id) { where.push('x.warehouse_id = ?'); args.push(int(q.warehouse_id)); }
    if (q.search) { where.push('(p.name LIKE ? OR p.sku LIKE ?)'); const s = `%${str(q.search)}%`; args.push(s, s); }
    const limit = Math.min(Math.max(int(q.limit, 50), 1), 500);
    const offset = Math.max(0, int(q.offset, 0));
    const cte = `WITH x AS (SELECT m.*, SUM(m.loose_delta) OVER (PARTITION BY m.product_id, m.warehouse_id ORDER BY m.id) AS after_pieces FROM stock_movements m)`;
    const base = `FROM x JOIN products p ON p.id = x.product_id WHERE ${where.join(' AND ')}`;
    const total = ctx.db.val(`${cte} SELECT COUNT(*) ${base}`, ...args);
    const rows = ctx.db.all(`${cte} SELECT x.id, x.at AS created_at, x.type AS movement_type, x.loose_delta AS qty_change, x.after_pieces - x.loose_delta AS pieces_before,
        x.after_pieces AS pieces_after, x.notes AS note, p.name AS product_name, p.sku,
        CASE WHEN x.ref_type = 'order' THEN (SELECT order_code FROM orders WHERE id = x.ref_id) END AS order_code
      ${base} ORDER BY x.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    return { rows, total_count: total };
  }, { perm: 'inventory.view' });

  // ---------- استلام البضائع ----------
  // ?id= فاتورة واحدة (لنافذة الاستلام من صفحة ثانية) — حتى لو اكتمل استلامها
  r.get('/api/inventory/receipts/pending', (ctx) => {
    const id = int(ctx.query.id);
    if (id) return { rows: receiptInvoices(ctx.db, { ids: [id] }) };
    return { rows: receiptInvoices(ctx.db, { search: str(ctx.query.search) }) };
  }, { perm: ['inventory.view', 'purchases'] });

  r.post('/api/inventory/receipts', (ctx) => {
    const b = ctx.body;
    const invId = int(b.purchase_invoice_id);
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', invId);
    if (!inv || inv.status !== 'CONFIRMED' || inv.is_deleted) throw bad('الفاتورة غير مؤكدة');
    const items = (Array.isArray(b.items) ? b.items : []).map((x) => ({ item_id: int(x.purchase_invoice_item_id || x.item_id), qty: int(x.qty_received ?? x.qty) })).filter((x) => x.item_id && x.qty > 0);
    if (!items.length) throw bad('يرجى تحديد كمية واحدة على الأقل');
    const m = r.match('POST', `/api/purchases/${invId}/receive`);
    if (!m) throw bad('مسار الاستلام غير متوفر');
    const date = str(b.received_at).slice(0, 10);
    const res = ctx.db.tx(() => {
      const out = m.route.handler({ ...ctx, params: { id: String(invId) }, body: { warehouse_id: int(b.warehouse_id), items } });
      const rid = out && out.receipt_id;
      if (rid) {
        ctx.db.run('UPDATE purchase_receipts SET notes = COALESCE(?, notes), at = COALESCE(?, at) WHERE id = ?',
          str(b.note) || null, /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date} 12:00:00` : null, rid);
      }
      const after = ctx.db.get('SELECT receipt_status FROM purchase_invoices WHERE id = ?', invId);
      const applied = after && after.receipt_status === 'RECEIVED' ? applyPendingTransport(ctx.db, ctx, invId) : 0;
      return { receipt_id: rid, receipt_status: after && after.receipt_status, transport_applied: applied };
    });
    return res;
  }, { perm: 'inventory.manage' });

  r.get('/api/inventory/receipts/history/:invoiceId', (ctx) => receiptRows(ctx.db, { invoiceId: int(ctx.params.invoiceId) }).rows, { perm: ['inventory.view', 'purchases'] });

  r.get('/api/inventory/receipts/log', (ctx) => {
    const limit = Math.min(Math.max(int(ctx.query.limit, 50), 1), 200);
    return receiptRows(ctx.db, { search: str(ctx.query.search), limit, offset: Math.max(0, int(ctx.query.offset, 0)) });
  }, { perm: ['inventory.view', 'purchases'] });

  // التراجع عن استلام: تُسحب كمياته من المخزن (من دفعات الفاتورة نفسها أولاً) ويُحذف الاستلام
  r.del('/api/inventory/receipts/:id', (ctx) => {
    const rid = int(ctx.params.id);
    const rc = ctx.db.get('SELECT * FROM purchase_receipts WHERE id = ?', rid);
    if (!rc) throw notFound('الاستلام غير موجود');
    const lines = ctx.db.all('SELECT * FROM purchase_receipt_items WHERE receipt_id = ?', rid);
    if (!lines.length || lines.some((l) => l.qty <= 0)) throw bad('لا يمكن التراجع عن هذا القيد');
    // بعد تعديل كميات الفاتورة (قيود عكس) يصير التراجع من تعديل الفاتورة نفسها حتى لا يُعكس مرتين
    const ph = lines.map(() => '?').join(',');
    if (ctx.db.val(`SELECT COUNT(*) FROM purchase_receipt_items WHERE qty < 0 AND item_id IN (${ph})`, ...lines.map((l) => l.item_id))) {
      throw bad('عُدّلت كميات هذه الفاتورة بعد الاستلام — عدّل الفاتورة من صفحة المشتريات بدل التراجع عن الاستلام');
    }
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', rc.invoice_id);
    ctx.db.tx(() => {
      for (const l of lines) {
        const it = ctx.db.get('SELECT * FROM purchase_invoice_items WHERE id = ?', l.item_id);
        if (!it) continue;
        const qty = Math.min(l.qty, it.qty_received);
        if (qty <= 0) continue;
        landed.reversePurchase(ctx.db, ctx, {
          invoiceId: inv.id, productId: it.product_id, warehouseId: rc.warehouse_id, unit: it.is_pieces ? 'piece' : 'carton', qty, notes: `تراجع عن استلام فاتورة ${inv.invoice_number}`,
        });
        ctx.db.run('UPDATE purchase_invoice_items SET qty_received = qty_received - ? WHERE id = ?', qty, it.id);
      }
      ctx.db.run('DELETE FROM purchase_receipt_items WHERE receipt_id = ?', rid);
      ctx.db.run('DELETE FROM purchase_receipts WHERE id = ?', rid);
      const P = purchasesModule();
      if (typeof P.recalcInvoice === 'function') P.recalcInvoice(ctx.db, inv.id);
    });
    audit(ctx.db, ctx, 'purchase.receipt.undo', 'purchase', inv.id, { invoice_number: inv.invoice_number, receipt: rid });
    return { ok: true };
  }, { perm: 'inventory.manage' });

  r.post('/api/inventory/receipts/invoice/:id/printed', (ctx) => {
    const id = int(ctx.params.id);
    ctx.db.run("UPDATE purchase_invoices SET printed_at = COALESCE(printed_at, datetime('now','localtime')) WHERE id = ?", id);
    return { printed_at: ctx.db.val('SELECT printed_at FROM purchase_invoices WHERE id = ?', id) };
  }, { perm: ['inventory.view', 'purchases'] });

  r.post('/api/inventory/receipts/invoice/:id/transport-free', (ctx) => {
    const id = int(ctx.params.id);
    const inv = ctx.db.get('SELECT id, invoice_number FROM purchase_invoices WHERE id = ?', id);
    if (!inv) throw notFound();
    ctx.db.run('UPDATE purchase_invoices SET transport_free = ? WHERE id = ?', ctx.body.free === false ? 0 : 1, id);
    audit(ctx.db, ctx, 'purchase.transport_free', 'purchase', id, { invoice_number: inv.invoice_number, free: ctx.body.free !== false });
    return { ok: true };
  }, { perm: 'inventory.manage' });

  // ترحيل إجباري (أدمن): تختفي من قائمة الاستلام المنتظرة
  r.post('/api/inventory/receipts/invoice/:id/archive-pending', (ctx) => {
    const id = int(ctx.params.id);
    const inv = ctx.db.get('SELECT id, invoice_number FROM purchase_invoices WHERE id = ?', id);
    if (!inv) throw notFound();
    ctx.db.tx(() => {
      ctx.db.run('UPDATE purchase_invoices SET pending_archived = ? WHERE id = ?', ctx.body.archived === false ? 0 : 1, id);
      if (ctx.body.archived !== false) applyPendingTransport(ctx.db, ctx, id);
    });
    audit(ctx.db, ctx, 'purchase.archive_pending', 'purchase', id, { invoice_number: inv.invoice_number });
    return { ok: true };
  }, { perm: 'admin' });

  // الصناديق لمصروف النقل (الخاص للأدمن فقط)
  r.get('/api/inventory/boxes', (ctx) => {
    const admin = can(ctx, 'admin');
    return {
      rows: ctx.db.all('SELECT id, name, is_default, is_private FROM cash_boxes WHERE active = 1 ORDER BY is_default DESC, id')
        .filter((b) => admin || !b.is_private).map((b) => ({ id: b.id, name: b.name, is_primary: !!b.is_default })),
    };
  }, { perm: 'inventory.manage' });

  // مصروف نقل فاتورة: حركة صندوق (مصروف نقليات) + يُوزَّع على كلفة بضاعتها (فوراً إن اكتمل الاستلام، وإلا عند اكتماله)
  r.post('/api/inventory/receipts/invoice/:id/transport', (ctx) => {
    const id = int(ctx.params.id);
    const b = ctx.body;
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
    if (!inv || inv.status !== 'CONFIRMED' || inv.is_deleted) throw bad('الفاتورة غير مؤكدة');
    const amount = Math.round(Math.abs(num(b.amount)));
    if (!amount) throw bad('أدخل مبلغ النقل');
    const box = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ? AND active = 1', int(b.box_id));
    if (!box) throw bad('اختر الصندوق');
    if (box.is_private && !can(ctx, 'admin')) throw bad('الصندوق الخاص للأدمن فقط');
    const note = str(b.note) || `نقل فاتورة #${inv.invoice_number}`;
    const res = ctx.db.tx(() => {
      const txId = ctx.db.run(`INSERT INTO cash_tx (box_id, currency, amount, type, category, ref_type, ref_id, notes, user_id)
        VALUES (?, 'IQD', ?, 'EXPENSE', 'TRANSPORT', 'purchase', ?, ?, ?)`, box.id, -amount, id, note, ctx.user.id).id;
      const tid = ctx.db.run('INSERT INTO purchase_transport (invoice_id, cash_tx_id, amount_iqd, cartons, note, user_id) VALUES (?, ?, ?, ?, ?, ?)',
        id, txId, amount, Math.max(0, int(b.cartons)), note, ctx.user.id).id;
      const applied = inv.receipt_status === 'RECEIVED' ? applyPendingTransport(ctx.db, ctx, id) : 0;
      return { id: tid, cash_tx_id: txId, applied };
    });
    audit(ctx.db, ctx, 'purchase.transport', 'purchase', id, { invoice_number: inv.invoice_number, amount });
    return res;
  }, { perm: 'inventory.manage' });

  // ---------- التسويات الموافق عليها (أدمن) ----------
  r.get('/api/inventory/settlements', (ctx) => {
    const days = Math.min(Math.max(int(ctx.query.days, 14), 1), 3650);
    const limit = Math.min(Math.max(int(ctx.query.limit, 1000), 1), 5000);
    const rows = ctx.db.all(`SELECT m.id, m.product_id, m.warehouse_id, m.type, m.cartons_delta, m.loose_delta, m.cost_iqd, m.notes AS note, m.at AS created_at,
        m.undone_at, p.name AS product_name, p.pack_size, w.name AS warehouse_name, u.full_name AS created_by_name, uu.full_name AS undone_by_name
      FROM stock_movements m JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id
      LEFT JOIN users u ON u.id = m.user_id LEFT JOIN users uu ON uu.id = m.undone_by
      WHERE m.type IN ('ADJ_IN','ADJ_OUT') AND m.undo_of IS NULL AND m.at >= datetime('now','localtime', ?)
      ORDER BY m.id DESC LIMIT ?`, `-${days} days`, limit);
    return rows.map((m) => {
      const kind = m.cartons_delta !== 0 ? 'carton' : 'piece';
      const qty = kind === 'carton' ? m.cartons_delta : m.loose_delta;
      return {
        kind,
        id: m.id,
        product_id: m.product_id,
        product_name: m.product_name,
        pack_size: pack(m.pack_size),
        warehouse_id: m.warehouse_id,
        warehouse_name: m.warehouse_name,
        qty,
        value_iqd: Math.round((m.cost_iqd || 0) * (m.type === 'ADJ_OUT' ? -1 : 1)),
        note: settlementSource(m.note),
        created_at: m.created_at,
        created_by_name: m.created_by_name,
        undone_at: m.undone_at,
        undone_by_name: m.undone_by_name,
      };
    });
  }, { perm: 'admin' });

  // تراجع = تسوية معاكسة بنفس الكمية (مرة واحدة)
  r.post('/api/inventory/settlements/:kind/:id/undo', (ctx) => {
    const id = int(ctx.params.id);
    const m = ctx.db.get('SELECT * FROM stock_movements WHERE id = ?', id);
    if (!m || !['ADJ_IN', 'ADJ_OUT'].includes(m.type)) throw notFound('التسوية غير موجودة');
    if (m.undone_at) throw bad('تم التراجع عن هذه التسوية سابقاً');
    if (m.undo_of) throw bad('هذا قيد تراجع');
    const kind = m.cartons_delta !== 0 ? 'carton' : 'piece';
    const qty = kind === 'carton' ? m.cartons_delta : m.loose_delta;
    if (!qty) throw bad('تسوية بلا كمية');
    const note = `تراجع عن تسوية #${m.id}${m.notes ? ` (${m.notes})` : ''}`;
    const reversed = ctx.db.tx(() => {
      const before = ctx.db.val('SELECT COALESCE(MAX(id), 0) FROM stock_movements');
      if (qty > 0) {
        stock.stockOut(ctx.db, {
          product_id: m.product_id, warehouse_id: m.warehouse_id, unit: kind, qty, type: 'ADJ_OUT', ref_type: 'adjust', user_id: ctx.user.id, notes: note, allowNegative: true,
        });
      } else {
        const pieces = Math.abs(m.qty_pieces) || 1;
        stock.stockIn(ctx.db, {
          product_id: m.product_id, warehouse_id: m.warehouse_id, unit: kind, qty: -qty, piece_cost: (m.cost_iqd || 0) / pieces, type: 'ADJ_IN', ref_type: 'adjust', user_id: ctx.user.id, notes: note,
        });
      }
      ctx.db.run("UPDATE stock_movements SET undo_of = ? WHERE id > ? AND type IN ('ADJ_IN','ADJ_OUT') AND product_id = ? AND warehouse_id = ?", m.id, before, m.product_id, m.warehouse_id);
      ctx.db.run("UPDATE stock_movements SET undone_at = datetime('now','localtime'), undone_by = ? WHERE id = ?", ctx.user.id, m.id);
      return -qty;
    });
    audit(ctx.db, ctx, 'stock.settlement.undo', 'product', m.product_id, { movement: m.id, qty: reversed, kind });
    return { ok: true, reversed_qty: reversed };
  }, { perm: 'admin' });

  // ---------- تتبع FIFO (قراءة فقط) ----------
  // الانحراف = الرصيد بالقطع − مجموع المتبقي بدفعات FIFO (لكل مادة/مخزن)
  r.get('/api/inventory/fifo/drift', (ctx) => {
    const rows = ctx.db.all(`SELECT b.product_id, b.warehouse_id, p.name AS product_name, p.sku, p.pack_size, w.name AS warehouse_name,
        b.cartons * MAX(1, p.pack_size) + b.loose_pieces AS bal_pieces, COALESCE(f.left_pieces, 0) AS fifo_pieces,
        (SELECT MAX(at) FROM stock_movements WHERE product_id = b.product_id AND warehouse_id = b.warehouse_id) AS last_change_at
      FROM stock_balance b JOIN products p ON p.id = b.product_id JOIN warehouses w ON w.id = b.warehouse_id
      LEFT JOIN (SELECT product_id, warehouse_id, SUM(qty_left) left_pieces FROM inventory_batches GROUP BY product_id, warehouse_id) f
        ON f.product_id = b.product_id AND f.warehouse_id = b.warehouse_id
      WHERE b.cartons * MAX(1, p.pack_size) + b.loose_pieces <> COALESCE(f.left_pieces, 0)
      ORDER BY ABS(b.cartons * MAX(1, p.pack_size) + b.loose_pieces - COALESCE(f.left_pieces, 0)) DESC LIMIT ?`, Math.min(Math.max(int(ctx.query.limit, 200), 1), 1000));
    return rows.map((x) => {
      const pk = pack(x.pack_size);
      return {
        product_id: x.product_id,
        warehouse_id: x.warehouse_id,
        product_name: x.product_name,
        sku: x.sku,
        warehouse_name: x.warehouse_name,
        balance: r2(x.bal_pieces / pk),
        fifo_total: r2(x.fifo_pieces / pk),
        drift: r2((x.bal_pieces - x.fifo_pieces) / pk),
        drift_pieces: x.bal_pieces - x.fifo_pieces,
        last_change_at: x.last_change_at,
      };
    });
  }, { perm: 'inventory.view' });

  // حركات المنتجات المنحرفة حالياً (آخر 100)
  r.get('/api/inventory/fifo/drift-moves', (ctx) => {
    const limit = Math.min(Math.max(int(ctx.query.limit, 100), 1), 500);
    const rows = ctx.db.all(`WITH d AS (
        SELECT b.product_id, b.warehouse_id FROM stock_balance b JOIN products p ON p.id = b.product_id
        LEFT JOIN (SELECT product_id, warehouse_id, SUM(qty_left) left_pieces FROM inventory_batches GROUP BY product_id, warehouse_id) f
          ON f.product_id = b.product_id AND f.warehouse_id = b.warehouse_id
        WHERE b.cartons * MAX(1, p.pack_size) + b.loose_pieces <> COALESCE(f.left_pieces, 0))
      SELECT m.id, m.at AS started_at, m.product_id, m.warehouse_id, m.type, m.qty_pieces, m.cartons_delta, m.loose_delta, m.notes, m.ref_type, m.ref_id,
        p.name AS product_name, p.sku, w.name AS warehouse_name,
        COALESCE((SELECT SUM(pieces) FROM batch_usage WHERE movement_id = m.id), 0) AS used_pieces
      FROM stock_movements m JOIN d ON d.product_id = m.product_id AND d.warehouse_id = m.warehouse_id
      JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id
      ORDER BY m.id DESC LIMIT ?`, limit);
    return { rows };
  }, { perm: 'inventory.view' });

  // تايملاين مادة/مخزن: الحركات مع الرصيد التراكمي (بالقطع)
  r.get('/api/inventory/fifo/timeline', (ctx) => {
    const pid = int(ctx.query.product_id);
    const wid = int(ctx.query.warehouse_id);
    const limit = Math.min(Math.max(int(ctx.query.limit, 200), 1), 2000);
    const rows = ctx.db.all(`SELECT * FROM (SELECT m.id, m.at AS occurred_at, m.type AS movement_type, m.qty_pieces AS qty_change, m.cartons_delta, m.loose_delta, m.notes AS note,
        SUM(m.qty_pieces) OVER (ORDER BY m.id) AS running_balance,
        COALESCE((SELECT SUM(pieces) FROM batch_usage WHERE movement_id = m.id), 0) AS used_pieces
      FROM stock_movements m WHERE m.product_id = ? AND m.warehouse_id = ?) ORDER BY id DESC LIMIT ?`, pid, wid, limit);
    const fifo = ctx.db.val('SELECT COALESCE(SUM(qty_left), 0) FROM inventory_batches WHERE product_id = ? AND warehouse_id = ?', pid, wid);
    const bal = ctx.db.get(`SELECT b.cartons * MAX(1, p.pack_size) + b.loose_pieces AS pieces FROM stock_balance b JOIN products p ON p.id = b.product_id
      WHERE b.product_id = ? AND b.warehouse_id = ?`, pid, wid);
    const moves = ctx.db.val('SELECT COALESCE(SUM(qty_pieces), 0) FROM stock_movements WHERE product_id = ? AND warehouse_id = ?', pid, wid);
    return {
      rows, fifo_now: fifo, balance_now: bal ? bal.pieces : 0, moves_total: moves,
    };
  }, { perm: 'inventory.view' });

  // ---------- القديمة (للتوافق) ----------
  // الأرصدة: لكل مادة ومخزن، مع «ينفد خلال» وآخر حركة
  r.get('/api/inventory/balances', (ctx) => {
    const q = ctx.query;
    const where = ['p.is_archived = 0'];
    const args = [];
    if (q.warehouse_id) { where.push('b.warehouse_id = ?'); args.push(int(q.warehouse_id)); }
    if (q.search) { where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.alt_code LIKE ?)'); const s = `%${str(q.search)}%`; args.push(s, s, s); }
    if (q.exclude_negative === '1') where.push('b.cartons >= 0 AND b.loose_pieces >= 0');
    if (q.only === 'negative') where.push('(b.cartons < 0 OR b.loose_pieces < 0)');
    if (q.only === 'positive') where.push('(b.cartons > 0 OR b.loose_pieces > 0)');
    if (q.only === 'zero') where.push('b.cartons = 0 AND b.loose_pieces = 0');
    const lastCond = {
      today: "date(m.last_at) = date('now','localtime')",
      week: "m.last_at >= datetime('now','localtime','-7 days')",
      month: "m.last_at >= datetime('now','localtime','-30 days')",
      old: "m.last_at < datetime('now','localtime','-30 days')",
      none: 'm.last_at IS NULL',
    }[q.last];
    if (lastCond) where.push(lastCond);
    const sql = `SELECT b.product_id, b.warehouse_id, w.name AS warehouse, p.sku, p.name, p.pack_size, p.cost_iqd, p.is_active, s.code AS supplier_code,
        b.cartons, b.loose_pieces, m.last_at,
        COALESCE(o.out30, 0) AS out30_pieces
      FROM stock_balance b
      JOIN products p ON p.id = b.product_id
      JOIN warehouses w ON w.id = b.warehouse_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      LEFT JOIN (SELECT product_id, warehouse_id, MAX(at) last_at FROM stock_movements GROUP BY product_id, warehouse_id) m
        ON m.product_id = b.product_id AND m.warehouse_id = b.warehouse_id
      LEFT JOIN (SELECT product_id, warehouse_id, -SUM(qty_pieces) out30 FROM stock_movements
                 WHERE at >= datetime('now','localtime','-30 days') AND type IN ('SALE','POS','CANCEL','RETURN') GROUP BY product_id, warehouse_id) o
        ON o.product_id = b.product_id AND o.warehouse_id = b.warehouse_id
      WHERE ${where.join(' AND ')}`;
    const sort = { most: '(b.cartons * p.pack_size + b.loose_pieces) DESC', least: '(b.cartons * p.pack_size + b.loose_pieces)', name: 'p.name', last: 'm.last_at DESC' }[q.sort] || 'p.name';
    const { limit, offset, page } = paging(q, 200, 5000);
    const total = ctx.db.val(`SELECT COUNT(*) FROM (${sql})`, ...args);
    const rows = ctx.db.all(`${sql} ORDER BY ${sort} LIMIT ? OFFSET ?`, ...args, limit, offset).map((x) => {
      const pieces = x.cartons * x.pack_size + x.loose_pieces;
      const perDay = x.out30_pieces / 30;
      return {
        ...x, total_pieces: pieces, days_left: perDay > 0 && pieces > 0 ? Math.ceil(pieces / perDay) : null, cost_iqd: can(ctx, 'orders.costs') ? x.cost_iqd : null,
      };
    });
    const sums = ctx.db.get(`SELECT COALESCE(SUM(b.cartons),0) cartons, COALESCE(SUM(CASE WHEN b.cartons > 0 THEN b.cartons * p.cost_iqd ELSE 0 END),0) value
      FROM stock_balance b JOIN products p ON p.id = b.product_id WHERE p.is_archived = 0`);
    return {
      rows, total, page, limit, sums: can(ctx, 'orders.costs') ? sums : { cartons: sums.cartons },
    };
  }, { perm: 'inventory.view' });

  r.get('/api/inventory/movements', (ctx) => {
    const q = ctx.query;
    const where = [];
    const args = [];
    if (q.product_id) { where.push('m.product_id = ?'); args.push(int(q.product_id)); }
    if (q.warehouse_id) { where.push('m.warehouse_id = ?'); args.push(int(q.warehouse_id)); }
    if (q.type) { where.push('m.type = ?'); args.push(q.type); }
    if (q.from) { where.push('date(m.at) >= ?'); args.push(q.from); }
    if (q.to) { where.push('date(m.at) <= ?'); args.push(q.to); }
    if (q.search) { where.push('(p.name LIKE ? OR p.sku LIKE ?)'); args.push(`%${q.search}%`, `%${q.search}%`); }
    const { limit, offset, page } = paging(q, 200, 2000);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = ctx.db.val(`SELECT COUNT(*) FROM stock_movements m JOIN products p ON p.id = m.product_id ${w}`, ...args);
    const rows = ctx.db.all(`SELECT m.*, p.name AS product_name, p.sku, p.pack_size, w.name AS warehouse, u.full_name AS user_name,
        CASE WHEN m.ref_type = 'order' THEN (SELECT order_code FROM orders WHERE id = m.ref_id) END AS order_code
      FROM stock_movements m JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id LEFT JOIN users u ON u.id = m.user_id
      ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    if (!can(ctx, 'orders.costs')) rows.forEach((x) => { x.cost_iqd = null; });
    return {
      rows, total, page, limit, types: stock.TYPES,
    };
  }, { perm: 'inventory.view' });

  // تسوية مخزون: ± كمية (كارتون أو قطع، والكارتون يقبل الكسور ⇐ قطع) أو ضبط على المعدود
  r.post('/api/inventory/adjust', (ctx) => {
    const b = ctx.body;
    const pid = int(b.product_id);
    const wid = int(b.warehouse_id);
    if (!pid || !wid) throw bad('اختر المادة والمخزن');
    const note = str(b.note) || 'تسوية';
    const res = ctx.db.tx(() => {
      if (b.mode === 'count') {
        return stock.adjustTo(ctx.db, {
          product_id: pid, warehouse_id: wid, cartons: int(b.cartons), loose_pieces: int(b.loose_pieces), user_id: ctx.user.id, notes: note,
        });
      }
      const p = stock.product(ctx.db, pid);
      const unit = b.unit === 'piece' ? 'piece' : 'carton';
      let parts;
      const raw = num(b.qty);
      if (!raw) throw bad('أدخل الكمية');
      if (unit === 'carton' && !Number.isInteger(raw)) {
        // كسر كارتون (مثل 0.5) ⇐ كراتين صحيحة + قطع
        const whole = Math.trunc(raw);
        const pieces = Math.round((raw - whole) * p.pack_size);
        parts = [['carton', whole], ['piece', pieces]].filter(([, q]) => q);
      } else parts = [[unit, Math.round(raw)]].filter(([, q]) => q);
      if (!parts.length) throw bad('الكمية أقل من قطعة واحدة');
      const one = (u, qty, autoOpen) => {
        if (qty < 0 && autoOpen) {
          // كسر كارتون بالسحب: نفك كراتين إن لم تكفِ القطع المفتوحة (مثل الرصيد العشري بالبرنامج الحالي)
          const bal = stock.ensureBalance(ctx.db, pid, wid);
          if (bal.loose_pieces < -qty && bal.cartons > 0) {
            const n = Math.min(Math.ceil((-qty - Math.max(0, bal.loose_pieces)) / p.pack_size), bal.cartons);
            stock.openCarton(ctx.db, {
              product_id: pid, warehouse_id: wid, cartons: n, user_id: ctx.user.id, notes: 'فك تلقائي لتسوية بكسر كارتون',
            });
          }
        }
        if (qty > 0) {
          return stock.stockIn(ctx.db, {
            product_id: pid, warehouse_id: wid, unit: u, qty, piece_cost: b.piece_cost !== undefined && b.piece_cost !== '' ? num(b.piece_cost) : undefined, type: 'ADJ_IN', ref_type: 'adjust', user_id: ctx.user.id, notes: note,
          });
        }
        // نقص: من نفس الشكل (بلا فتح كراتين)
        const bal = stock.ensureBalance(ctx.db, pid, wid);
        return stock.adjustTo(ctx.db, {
          product_id: pid, warehouse_id: wid, cartons: u === 'carton' ? bal.cartons + qty : bal.cartons, loose_pieces: u === 'piece' ? bal.loose_pieces + qty : bal.loose_pieces, user_id: ctx.user.id, notes: note, pack: p.pack_size,
        });
      };
      const fractional = unit === 'carton' && !Number.isInteger(raw);
      // كمية صحيحة: نفس السلوك والناتج السابق تماماً
      if (parts.length === 1) return one(parts[0][0], parts[0][1], fractional && parts[0][0] === 'piece');
      const out = { cartons_diff: 0, loose_diff: 0, cost: 0 };
      for (const [u, qty] of parts) {
        out.cost += one(u, qty, fractional && u === 'piece').cost;
        if (u === 'carton') out.cartons_diff += qty; else out.loose_diff += qty;
      }
      return out;
    });
    audit(ctx.db, ctx, 'stock.adjust', 'product', pid, { ...b });
    return res;
  }, { perm: 'inventory.manage' });

  r.post('/api/inventory/transfer', (ctx) => {
    const b = ctx.body;
    ctx.db.tx(() => stock.transfer(ctx.db, {
      product_id: int(b.product_id), from: int(b.from), to: int(b.to), unit: b.unit === 'piece' ? 'piece' : 'carton', qty: int(b.qty), user_id: ctx.user.id, notes: str(b.note) || null,
    }));
    audit(ctx.db, ctx, 'stock.transfer', 'product', int(b.product_id), b);
    return { ok: true };
  }, { perm: 'inventory.manage' });

  r.post('/api/inventory/open-carton', (ctx) => {
    const b = ctx.body;
    ctx.db.tx(() => stock.openCarton(ctx.db, {
      product_id: int(b.product_id), warehouse_id: int(b.warehouse_id), cartons: int(b.cartons, 1), user_id: ctx.user.id, notes: str(b.note) || null,
    }));
    return { ok: true };
  }, { perm: 'inventory.manage' });

  r.post('/api/inventory/close-carton', (ctx) => {
    const b = ctx.body;
    ctx.db.tx(() => stock.closeCarton(ctx.db, {
      product_id: int(b.product_id), warehouse_id: int(b.warehouse_id), cartons: int(b.cartons, 1), user_id: ctx.user.id, notes: str(b.note) || null,
    }));
    return { ok: true };
  }, { perm: 'inventory.manage' });

  // دفعات FIFO لمادة (الأقدم أولاً) — الكلفة لمن يرى الكلفة فقط
  r.get('/api/inventory/batches', (ctx) => {
    const pid = int(ctx.query.product_id);
    const rows = ctx.db.all(`SELECT b.*, w.name AS warehouse, w.name AS warehouse_name, p.pack_size,
        CASE WHEN b.source_type = 'PURCHASE' THEN i.invoice_number END AS invoice_number,
        CASE WHEN b.source_type = 'PURCHASE' THEN s.name END AS supplier_name,
        CASE WHEN b.source_type = 'PURCHASE' THEN i.usd_rate END AS usd_rate,
        CASE WHEN b.source_type = 'PURCHASE' THEN (SELECT currency FROM purchase_invoice_items WHERE invoice_id = i.id AND product_id = b.product_id LIMIT 1) END AS item_currency
      FROM inventory_batches b JOIN warehouses w ON w.id = b.warehouse_id JOIN products p ON p.id = b.product_id
      LEFT JOIN purchase_invoices i ON b.source_type = 'PURCHASE' AND i.id = b.source_id LEFT JOIN suppliers s ON s.id = i.supplier_id
      WHERE b.product_id = ? AND (b.qty_left <> 0 OR ? = '1') ORDER BY b.received_at, b.id`, pid, ctx.query.all || '');
    const costs = can(ctx, 'orders.costs');
    return {
      rows: rows.map((b) => {
        const pk = pack(b.pack_size);
        const cartonIqd = Math.round(b.piece_cost * pk);
        const usd = b.item_currency === 'USD' && b.usd_rate ? r2(cartonIqd / b.usd_rate) : null;
        return {
          ...b,
          piece_cost: costs ? b.piece_cost : null,
          cost_price_iqd: costs ? cartonIqd : null,
          cost_price_usd: costs ? usd : null,
          exchange_rate: usd ? b.usd_rate : null,
          qty_received: r2(b.qty_in / pk),
          qty_remaining: r2(b.qty_left / pk),
          created_at: b.received_at,
        };
      }),
    };
  }, { perm: 'inventory.view' });

  // تعديل كلفة دفعة (أدمن): كلفة القطعة، أو كلفة الكارتون بالدينار (أو بالدولار × سعر الصرف)
  r.put('/api/inventory/batches/:id', (ctx) => {
    const id = int(ctx.params.id);
    const b = ctx.db.get('SELECT b.*, p.pack_size FROM inventory_batches b JOIN products p ON p.id = b.product_id WHERE b.id = ?', id);
    if (!b) throw notFound();
    const body = ctx.body;
    let pieceCost;
    if (body.piece_cost !== undefined && body.piece_cost !== '') pieceCost = num(body.piece_cost);
    else {
      const given = (v) => v !== undefined && v !== null && v !== '';
      const usd = given(body.cost_price_usd) ? num(body.cost_price_usd) : null;
      const rate = num(body.exchange_rate);
      let cartonIqd = null;
      if (given(body.cost_price_iqd)) cartonIqd = num(body.cost_price_iqd);
      else if (usd !== null && usd > 0 && rate > 0) cartonIqd = usd * rate;
      if (cartonIqd === null || !(cartonIqd >= 0)) throw bad('كلفة غير صالحة');
      pieceCost = cartonIqd / pack(b.pack_size);
    }
    if (!(pieceCost >= 0)) throw bad('كلفة غير صالحة');
    ctx.db.run('UPDATE inventory_batches SET piece_cost = ? WHERE id = ?', pieceCost, id);
    audit(ctx.db, ctx, 'batch.cost', 'batch', id, { from: b.piece_cost, to: pieceCost });
    return { ok: true, piece_cost: pieceCost, cost_price_iqd: Math.round(pieceCost * pack(b.pack_size)) };
  }, { perm: 'admin' });

  r.post('/api/inventory/rebuild', (ctx) => {
    const before = ctx.db.get('SELECT COALESCE(SUM(cartons),0) c, COALESCE(SUM(loose_pieces),0) l FROM stock_balance');
    stock.rebuildBalances(ctx.db);
    const after = ctx.db.get('SELECT COALESCE(SUM(cartons),0) c, COALESCE(SUM(loose_pieces),0) l FROM stock_balance');
    audit(ctx.db, ctx, 'stock.rebuild', 'system', null, { before, after });
    return { before, after };
  }, { perm: 'admin' });

  // المخازن
  r.post('/api/warehouses', (ctx) => {
    const name = str(ctx.body.name);
    if (!name) throw bad('اسم المخزن مطلوب');
    const { id } = ctx.db.run('INSERT INTO warehouses (name) VALUES (?)', name);
    return { id };
  }, { perm: 'admin' });
  r.put('/api/warehouses/:id', (ctx) => {
    const id = int(ctx.params.id);
    const b = ctx.body;
    ctx.db.tx(() => {
      if (b.is_default) ctx.db.run('UPDATE warehouses SET is_default = 0');
      ctx.db.run('UPDATE warehouses SET name = COALESCE(?, name), active = COALESCE(?, active), is_default = COALESCE(?, is_default) WHERE id = ?',
        b.name ? str(b.name) : null, b.active === undefined ? null : (b.active ? 1 : 0), b.is_default ? 1 : null, id);
    });
    return { ok: true };
  }, { perm: 'admin' });
};
