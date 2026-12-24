// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// التقارير: المبيعات والأرباح، الأكثر ربحاً، الأسرع بيعاً، المبيعات اليومية، الراكد
const { int, num, getSetting } = require('../lib/util');
const { can } = require('../auth');
const { STATS } = require('./customers');

function range(q) {
  const from = q.from || '2000-01-01';
  const to = q.to || '2999-12-31';
  return { from, to };
}

// سطور البيع المحسوبة: غير الملغاة، حسب تاريخ الفاتورة
const LIVE = "o.status NOT IN ('CANCELLED','RETURNED') AND date(o.created_at) BETWEEN ? AND ?";

module.exports = (r) => {
  r.get('/api/reports/summary', (ctx) => {
    const { from, to } = range(ctx.query);
    const db = ctx.db;
    const s = db.get(`SELECT COUNT(DISTINCT o.cart_id) invoices, COALESCE(SUM(o.total_iqd),0) sales, COALESCE(SUM(o.cost_iqd),0) cost,
        COALESCE(SUM(CASE WHEN o.payment_type = 'CREDIT' THEN o.total_iqd ELSE 0 END),0) credit_sales,
        ROUND(COALESCE(SUM(CASE WHEN o.currency = 'USD' THEN o.total_cur ELSE 0 END),0),2) sales_usd,
        COALESCE(SUM(CASE WHEN o.total_iqd < o.cost_iqd THEN o.total_iqd - o.cost_iqd ELSE 0 END),0) loss
      FROM orders o WHERE ${LIVE}`, from, to);
    // المقبوض من الزبائن (نقدي + تسديد ديون − مرجوع) والسماحات
    const pay = db.get(`SELECT COALESCE(SUM(CASE WHEN is_waiver = 0 THEN amount_iqd ELSE 0 END),0) collected, COALESCE(SUM(CASE WHEN is_waiver = 1 THEN amount_iqd ELSE 0 END),0) waived
      FROM customer_payments WHERE date(at) BETWEEN ? AND ?`, from, to);
    const debt = db.get(`SELECT COUNT(*) n, COALESCE(SUM(MAX(balance_iqd,0)),0) total, ROUND(COALESCE(SUM(MAX(balance_usd,0)),0),2) total_usd
      FROM (${STATS}) c WHERE c.balance_iqd > 0 OR c.balance_usd > 0`);
    const rate = num(getSetting(db, 'usd_rate', '1500')) || 1500;
    // المصاريف (عدا الموزعة على البضاعة لأنها داخلة بالكلفة)
    const exp = db.get(`SELECT COALESCE(SUM(CASE WHEN currency = 'USD' THEN -amount * ? ELSE -amount END),0) total FROM cash_tx
      WHERE type = 'EXPENSE' AND is_void = 0 AND COALESCE(ref_type,'') <> 'purchase' AND date(at) BETWEEN ? AND ?`, rate, from, to).total;
    const byCat = db.all(`SELECT COALESCE(category,'OTHER') category, SUM(CASE WHEN currency = 'USD' THEN -amount * ? ELSE -amount END) total FROM cash_tx
      WHERE type = 'EXPENSE' AND is_void = 0 AND COALESCE(ref_type,'') <> 'purchase' AND date(at) BETWEEN ? AND ? GROUP BY category`, rate, from, to);
    const adj = db.get(`SELECT COALESCE(SUM(CASE WHEN type = 'ADJ_OUT' THEN cost_iqd ELSE 0 END),0) - COALESCE(SUM(CASE WHEN type = 'ADJ_IN' THEN cost_iqd ELSE 0 END),0) AS loss
      FROM stock_movements WHERE type IN ('ADJ_IN','ADJ_OUT') AND date(at) BETWEEN ? AND ?`, from, to).loss;
    const gross = s.sales - s.cost;
    const out = {
      from, to, invoices: s.invoices, sales: s.sales, credit_sales: s.credit_sales, cash_sales: s.sales - s.credit_sales,
      collected: pay.collected, debt_total: debt.total, debt_total_usd: debt.total_usd, debt_count: debt.n, sales_usd: s.sales_usd,
    };
    if (can(ctx, 'orders.costs')) {
      Object.assign(out, {
        cost: Math.round(s.cost),
        gross_profit: Math.round(gross),
        expenses: Math.round(exp),
        expenses_by_category: byCat,
        waived: pay.waived,
        stock_adjust_loss: Math.round(adj),
        net_profit: Math.round(gross - exp - pay.waived),
        loss_sales: Math.round(s.loss),
      });
    }
    return out;
  }, { perm: 'reports' });

  // الأكثر ربحاً / الأكثر مبيعاً (أسرع بيعاً) لكل مادة
  r.get('/api/reports/products', (ctx) => {
    const { from, to } = range(ctx.query);
    const sort = ctx.query.sort === 'qty' ? 'cartons DESC' : 'profit DESC';
    const days = Math.max(1, Math.round((new Date(to > '2900' ? Date.now() : `${to}T23:59:59`) - new Date(from < '2001' ? (ctx.db.val('SELECT MIN(created_at) FROM orders') || Date.now()) : `${from}T00:00:00`)) / 86400000));
    const rows = ctx.db.all(`SELECT o.product_id, p.sku, p.name, p.pack_size, s.code AS supplier_code,
        SUM(CASE WHEN o.is_piece_sale = 1 THEN o.total_pieces * 1.0 / o.pack_size ELSE o.qty END) AS cartons,
        COUNT(DISTINCT o.cart_id) AS invoices, SUM(o.total_iqd) AS sales, SUM(o.cost_iqd) AS cost,
        SUM(o.total_iqd - o.cost_iqd) AS profit,
        COALESCE((SELECT SUM(cartons) FROM stock_balance WHERE product_id = o.product_id),0) AS stock_cartons
      FROM orders o JOIN products p ON p.id = o.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE ${LIVE} GROUP BY o.product_id ORDER BY ${sort} LIMIT ?`, from, to, Math.min(int(ctx.query.limit, 30), 500));
    const out = rows.map((x) => {
      const perDay = x.cartons / days;
      return {
        ...x, cartons: Math.round(x.cartons * 100) / 100, per_day: Math.round(perDay * 100) / 100, days_left: perDay > 0 && x.stock_cartons > 0 ? Math.ceil(x.stock_cartons / perDay) : null,
      };
    });
    if (!can(ctx, 'orders.costs')) out.forEach((x) => { delete x.cost; delete x.profit; });
    return { rows: out, days };
  }, { perm: 'reports' });

  r.get('/api/reports/daily', (ctx) => {
    const { from, to } = range(ctx.query);
    const rows = ctx.db.all(`SELECT date(o.created_at) d, COUNT(DISTINCT o.cart_id) invoices, SUM(o.total_iqd) sales,
        SUM(CASE WHEN o.payment_type = 'CREDIT' THEN o.total_iqd ELSE 0 END) credit_sales, SUM(o.total_iqd - o.cost_iqd) profit
      FROM orders o WHERE ${LIVE} GROUP BY d ORDER BY d DESC LIMIT 400`, from, to);
    if (!can(ctx, 'orders.costs')) rows.forEach((x) => { delete x.profit; });
    return { rows };
  }, { perm: 'reports' });

  // المخزون: الراكد (رصيد بلا حركة N يوم) والقليل (< 5)
  r.get('/api/reports/stock-alerts', (ctx) => {
    const days = Math.max(1, int(ctx.query.slow_days, 30));
    const slow = ctx.db.all(`SELECT p.id, p.sku, p.name, SUM(b.cartons) cartons, MAX(m.last_at) last_at FROM products p JOIN stock_balance b ON b.product_id = p.id
      LEFT JOIN (SELECT product_id, MAX(at) last_at FROM stock_movements GROUP BY product_id) m ON m.product_id = p.id
      WHERE p.is_active = 1 AND p.is_archived = 0 GROUP BY p.id HAVING cartons > 0 AND (last_at IS NULL OR last_at < datetime('now','localtime', ?))
      ORDER BY last_at LIMIT 100`, `-${days} days`);
    const low = ctx.db.all(`SELECT p.id, p.sku, p.name, SUM(b.cartons) cartons FROM products p JOIN stock_balance b ON b.product_id = p.id
      WHERE p.is_active = 1 AND p.is_archived = 0 GROUP BY p.id HAVING cartons < 5 AND cartons <> 0 ORDER BY cartons LIMIT 100`);
    return { slow, low, slow_days: days };
  }, { perm: ['reports', 'inventory.view'] });
};
