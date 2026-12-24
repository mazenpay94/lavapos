// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
const { bad, notFound } = require('../http');
const {
  int, str, normPhone, audit, getSetting,
} = require('../lib/util');
const { can } = require('../auth');
const F = require('../lib/fx');

// إحصاءات الزبون: الفواتير والربح والمشتريات والرصيد المستحق (ذمة دينار وذمة دولار منفصلتان)
const STATS = `
  SELECT c.*,
    COALESCE(s.invoices,0) AS invoices_count,
    COALESCE(s.purchases,0) AS purchases_iqd,
    COALESCE(s.profit,0) AS profit_iqd,
    s.last_order_at,
    COALESCE(s.offline_due,0) - COALESCE(p.paid,0) AS balance_iqd,
    ROUND(COALESCE(s.offline_due_usd,0) - COALESCE(p.paid_usd,0), 2) AS balance_usd
  FROM customers c
  LEFT JOIN (
    SELECT customer_id,
      COUNT(DISTINCT CASE WHEN status = 'ARRIVED' THEN cart_id END) AS invoices,
      SUM(CASE WHEN status = 'ARRIVED' THEN total_iqd ELSE 0 END) AS purchases,
      SUM(CASE WHEN status = 'ARRIVED' THEN total_iqd - cost_iqd ELSE 0 END) AS profit,
      MAX(CASE WHEN status <> 'CANCELLED' THEN created_at END) AS last_order_at,
      ${F.DUE_IQD} AS offline_due,
      ${F.DUE_USD} AS offline_due_usd
    FROM orders GROUP BY customer_id
  ) s ON s.customer_id = c.id
  LEFT JOIN (SELECT customer_id, ${F.PAID_IQD} AS paid, ${F.PAID_USD} AS paid_usd FROM customer_payments GROUP BY customer_id) p ON p.customer_id = c.id`;

const isWalkin = (db, id) => int(id) === int(getSetting(db, 'walkin_customer_id'));

module.exports = (r) => {
  // بحث بالهاتف عند إضافة زبون
  r.get('/api/customers/lookup', (ctx) => {
    const ph = normPhone(ctx.query.phone);
    if (ph.length < 4) return { customer: null };
    const c = ctx.db.get(`SELECT * FROM (${STATS}) c WHERE c.phone = ? OR c.phone2 = ?`, ph, ph);
    if (!c) {
      const like = ctx.db.all(`SELECT id, name, phone, province, city FROM customers WHERE phone LIKE ? LIMIT 8`, `%${ph.slice(1)}%`);
      return { customer: null, suggestions: like };
    }
    if (!can(ctx, 'orders.costs')) delete c.profit_iqd;
    return { customer: c };
  }, { perm: 'pos' });

  r.get('/api/customers/:id', (ctx) => {
    const c = ctx.db.get(`SELECT * FROM (${STATS}) c WHERE c.id = ?`, int(ctx.params.id));
    if (!c) throw notFound();
    const orders = ctx.db.all(`SELECT id, order_code, cart_id, channel, status, product_name, qty, is_piece_sale, total_pieces, total_iqd, currency, total_cur, payment_type, created_at
      FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 500`, c.id);
    const payments = ctx.db.all(`SELECT p.*, u.full_name AS user_name, b.name AS box_name FROM customer_payments p
      LEFT JOIN users u ON u.id = p.user_id LEFT JOIN cash_boxes b ON b.id = p.box_id WHERE p.customer_id = ? ORDER BY p.id DESC`, c.id);
    if (!can(ctx, 'orders.costs')) delete c.profit_iqd;
    c.is_walkin = isWalkin(ctx.db, c.id);
    return { customer: c, orders, payments };
  }, { perm: 'pos' });

  r.post('/api/customers', (ctx) => {
    const b = ctx.body;
    const phone = normPhone(b.phone);
    if (phone.length < 11) throw bad('رقم الهاتف غير صحيح (11 رقم)');
    if (ctx.db.get('SELECT id FROM customers WHERE phone = ?', phone)) throw bad('الرقم مسجّل لزبون آخر');
    const { id } = ctx.db.run('INSERT INTO customers (name, phone, phone2, province, city, address, notes, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      str(b.name), phone, normPhone(b.phone2) || null, str(b.province) || null, str(b.city) || null, str(b.address) || null, str(b.notes) || null, 'offline');
    audit(ctx.db, ctx, 'customer.create', 'customer', id);
    return { id };
  }, { perm: 'pos' });

  r.put('/api/customers/:id', (ctx) => {
    const id = int(ctx.params.id);
    const cur = ctx.db.get('SELECT * FROM customers WHERE id = ?', id);
    if (!cur) throw notFound();
    if (isWalkin(ctx.db, id)) throw bad('حساب «زبون نقدي» ثابت للبيع بلا اسم، ولا يُعدَّل');
    const b = ctx.body;
    const phone = b.phone !== undefined ? normPhone(b.phone) : cur.phone;
    if (phone.length < 11) throw bad('رقم الهاتف غير صحيح (11 رقم)');
    if (phone !== cur.phone && ctx.db.get('SELECT id FROM customers WHERE phone = ? AND id <> ?', phone, id)) throw bad('الرقم مسجّل لزبون آخر');
    ctx.db.run('UPDATE customers SET name = ?, phone = ?, phone2 = ?, province = ?, city = ?, address = ?, notes = ? WHERE id = ?',
      b.name !== undefined ? str(b.name) : cur.name, phone, b.phone2 !== undefined ? (normPhone(b.phone2) || null) : cur.phone2,
      b.province !== undefined ? (str(b.province) || null) : cur.province, b.city !== undefined ? (str(b.city) || null) : cur.city,
      b.address !== undefined ? (str(b.address) || null) : cur.address, b.notes !== undefined ? (str(b.notes) || null) : cur.notes, id);
    audit(ctx.db, ctx, 'customer.update', 'customer', id);
    return { ok: true };
  }, { perm: 'pos' });

};

module.exports.STATS = STATS;
