// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// رأس المال = كل الأصول − كل الالتزامات (يُحسب لحظياً من البيانات نفسها)
const { num, getSetting } = require('./util');
const F = require('./fx');
const commitments = require('./commitments');

function capital(db) {
  const rate = num(getSetting(db, 'usd_rate', '1500')) || 1500;
  const cash = db.get(`SELECT
      COALESCE(SUM(b.opening_iqd),0) + COALESCE((SELECT SUM(amount) FROM cash_tx WHERE currency = 'IQD' AND is_void = 0),0) AS iqd,
      COALESCE(SUM(b.opening_usd),0) + COALESCE((SELECT SUM(amount) FROM cash_tx WHERE currency = 'USD' AND is_void = 0),0) AS usd
    FROM cash_boxes b`);
  // المخزون بكلفته الفعلية (دفعات الأقدم أولاً المتبقية؛ العجز بالسالب يُطرح لأنه بضاعة مبيعة لم تُشترَ بعد)
  const stock = db.get('SELECT COALESCE(SUM(qty_left * piece_cost),0) AS v, COALESCE(SUM(CASE WHEN qty_left < 0 THEN qty_left * piece_cost ELSE 0 END),0) AS deficit FROM inventory_batches');
  // بضاعة طلبات مفتوحة (مخصومة من المخزون لكنها ما زالت عندنا) — بكلفتها
  const pending = db.get("SELECT COALESCE(SUM(cost_iqd),0) v, COUNT(*) n FROM orders WHERE status IN ('PENDING','CREATED','DELAYED')");
  // المرسل: بضاعة عند شركة التوصيل لم تصل بعد — بكلفتها (والمتوقع بسعر البيع للعلم)
  const sent = db.get("SELECT COALESCE(SUM(cost_iqd),0) v, COALESCE(SUM(total_iqd - delivery_fee_iqd),0) expected, COUNT(*) n FROM orders WHERE status = 'SENT'");
  // واصل لم يُستلم مبلغه من الشركة بعد (تسوية قيد التدقيق أو بلا تسوية)
  const carrier = db.get(`SELECT COALESCE(SUM(o.total_iqd - o.delivery_fee_iqd),0) v, COUNT(*) n FROM orders o LEFT JOIN settlements s ON s.id = o.settlement_id
    WHERE o.status = 'ARRIVED' AND o.channel = 'online' AND (o.settlement_id IS NULL OR s.status = 'PENDING')`);
  // ذمم زبائن نقطة البيع: دينار ودولار منفصلتان، والدولار يُقيَّم بسعر الصرف الحالي
  const cust = db.get(`SELECT COALESCE(SUM(MAX(bal,0)),0) debts, COALESCE(SUM(MAX(-bal,0)),0) credits,
      ROUND(COALESCE(SUM(MAX(usd,0)),0),2) debts_usd, ROUND(COALESCE(SUM(MAX(-usd,0)),0),2) credits_usd FROM (
      SELECT COALESCE((SELECT ${F.DUE_IQD} FROM orders WHERE customer_id = c.id),0)
          - COALESCE((SELECT ${F.PAID_IQD} FROM customer_payments WHERE customer_id = c.id),0) AS bal,
        ROUND(COALESCE((SELECT ${F.DUE_USD} FROM orders WHERE customer_id = c.id),0)
          - COALESCE((SELECT ${F.PAID_USD} FROM customer_payments WHERE customer_id = c.id),0), 2) AS usd FROM customers c)`);
  // ديون الموردين (وسلفهم)
  const sup = db.all('SELECT id FROM suppliers').map((s) => require('../routes/purchases').supplierBalance(db, s.id)); // eslint-disable-line global-require
  const supDebt = sup.reduce((a, b) => a + Math.max(0, b.iqd) + Math.max(0, b.usd) * rate, 0);
  const supAdv = sup.reduce((a, b) => a + Math.max(0, -b.iqd) + Math.max(0, -b.usd) * rate, 0);
  // الالتزامات المستحقة غير المدفوعة (والمدفوع مقدماً)
  // (الدولار يُحوَّل بسعر الصرف، وغير معلوم المبلغ لا يدخل، وفرع «دين» على الموظف معكوس: باقيه لنا لا علينا)
  const comm = commitments.list(db).filter((c) => c.active && c.is_amount_known);
  const isDebt = (c) => !!c.parent_id && String(c.name || '').trim().startsWith('دين');
  const val = (c) => (c.currency === 'USD' ? rate : 1) * (isDebt(c) ? -c.remaining : c.remaining);
  const commDue = comm.reduce((a, c) => a + Math.max(0, val(c)), 0);
  const commAdv = comm.reduce((a, c) => a + Math.max(0, -val(c)), 0);
  const assets = {
    cash_iqd: Math.round(cash.iqd),
    cash_usd: Math.round(cash.usd * 100) / 100,
    cash_usd_iqd: Math.round(cash.usd * rate),
    stock_iqd: Math.round(stock.v),
    stock_deficit_iqd: Math.round(stock.deficit),
    pending_goods_iqd: Math.round(pending.v),
    sent_goods_iqd: Math.round(sent.v),
    carrier_due_iqd: Math.round(carrier.v),
    customer_debts_iqd: Math.round(cust.debts + cust.debts_usd * rate),
    customer_debts_usd: cust.debts_usd, // ضمن السطر أعلاه
    supplier_advances_iqd: Math.round(supAdv),
    commitments_prepaid_iqd: Math.round(commAdv),
  };
  const liabilities = {
    supplier_debts_iqd: Math.round(supDebt),
    customer_credits_iqd: Math.round(cust.credits + cust.credits_usd * rate),
    customer_credits_usd: cust.credits_usd,
    commitments_due_iqd: Math.round(commDue),
  };
  const totalAssets = assets.cash_iqd + assets.cash_usd_iqd + assets.stock_iqd + assets.pending_goods_iqd + assets.sent_goods_iqd
    + assets.carrier_due_iqd + assets.customer_debts_iqd + assets.supplier_advances_iqd + assets.commitments_prepaid_iqd;
  const totalLiab = liabilities.supplier_debts_iqd + liabilities.customer_credits_iqd + liabilities.commitments_due_iqd;
  return {
    usd_rate: rate,
    assets,
    liabilities,
    info: {
      pending_orders: pending.n, sent_orders: sent.n, sent_expected_iqd: Math.round(sent.expected), carrier_orders: carrier.n,
    },
    total_assets_iqd: Math.round(totalAssets),
    total_liabilities_iqd: Math.round(totalLiab),
    capital_iqd: Math.round(totalAssets - totalLiab),
  };
}

module.exports = { capital };
