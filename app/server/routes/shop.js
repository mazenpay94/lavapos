// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// مسارات خفيفة لنسخة نقطة البيع: عدّادات القائمة، المحافظات، وكشف المدينين
const { can } = require('../auth');
const { STATS } = require('./customers');
const { creditOf } = require('../lib/credit');
const F = require('../lib/fx');

const PROVINCES = ['بغداد', 'البصرة', 'نينوى', 'أربيل', 'السليمانية', 'دهوك', 'حلبجة', 'كركوك', 'الأنبار', 'ديالى', 'صلاح الدين', 'بابل',
  'كربلاء', 'النجف', 'القادسية', 'واسط', 'ميسان', 'ذي قار', 'المثنى'];

module.exports = (r) => {
  r.get('/api/shop/counters', (ctx) => {
    const { db } = ctx;
    const out = { receipts_pending: 0 };
    if (can(ctx, 'inventory.view') || can(ctx, 'purchases')) {
      out.receipts_pending = db.val(`SELECT COUNT(DISTINCT i.id) FROM purchase_invoices i JOIN purchase_invoice_items it ON it.invoice_id = i.id
        WHERE i.status = 'CONFIRMED' AND i.is_deleted = 0 AND i.pending_archived = 0 AND it.qty > it.qty_received`) || 0;
    }
    return out;
  });

  r.get('/api/shop/provinces', () => ({ provinces: PROVINCES }));

  // المدينون: كل زبون عليه دين دينار أو دولار، الأعلى أولاً (بالمعادل)، مع آخر فاتورة وآخر تسديد
  r.get('/api/reports/debtors', (ctx) => {
    const rows = ctx.db.all(`SELECT c.id, c.name, c.phone, c.province, c.city, c.balance_iqd, c.balance_usd, c.last_order_at,
        (SELECT MAX(at) FROM customer_payments WHERE customer_id = c.id AND is_waiver = 0 AND amount_iqd > 0) AS last_payment_at
      FROM (${STATS}) c WHERE c.balance_iqd > 0 OR c.balance_usd > 0 ORDER BY MAX(c.balance_iqd, 0) + MAX(c.balance_usd, 0) * ? DESC, c.id`, F.rateOf(ctx.db));
    const credit = creditOf(ctx.db, rows.map((x) => x.id));
    rows.forEach((x) => { x.credit = credit.get(x.id); });
    return { rows, total: rows.reduce((s, x) => s + Math.max(0, x.balance_iqd), 0), total_usd: F.r2(rows.reduce((s, x) => s + Math.max(0, x.balance_usd), 0)) };
  }, { perm: ['reports', 'pos'] });
};
