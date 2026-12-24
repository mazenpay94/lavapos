// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
const { getSetting, setSetting, audit } = require('../lib/util');

// الإعدادات المسموح تعديلها من الواجهة (مفتاح ⇐ وصف)
const KEYS = {
  company_name: 'اسم المحل',
  company_phone: 'هاتف المحل',
  company_address: 'عنوان المحل',
  invoice_note: 'ملاحظة أسفل القائمة',
  support_line: 'سطر الدعم أسفل القائمة',
  usd_rate: 'سعر صرف الدولار',
  credit_days: 'مهلة الدين بالأيام',
  transfer_fee_per_million_iqd: 'سقف أجور الحوالة لكل مليون دينار',
  transfer_fee_per_10000_usd: 'سقف أجور الحوالة لكل 10,000 دولار',
  default_warehouse_id: 'المخزن الافتراضي',
  purchase_entry_type: 'إدخال فاتورة الشراء المقترح',
  default_box_id: 'الصندوق الافتراضي',
  pos_box_id: 'صندوق نقطة البيع',
  price_markup_pct: 'نسبة الربح المقترحة',
  price_markup_base: 'إضافة ثابتة قبل النسبة',
  shortage_days: 'أيام حساب سرعة البيع للنواقص',
  shortage_cover_days: 'أيام التغطية للنواقص',
  server_port: 'منفذ البرنامج',
  allow_negative_stock: 'السماح بالبيع بالسالب',
};

module.exports = (r) => {
  r.get('/api/settings', (ctx) => {
    const out = {};
    for (const k of Object.keys(KEYS)) out[k] = getSetting(ctx.db, k);
    return { settings: out };
  });

  r.put('/api/settings', (ctx) => {
    const changed = {};
    for (const [k, v] of Object.entries(ctx.body || {})) {
      if (!(k in KEYS)) continue;
      const val = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '');
      if (getSetting(ctx.db, k) !== val) { setSetting(ctx.db, k, val); changed[k] = val; }
    }
    if (Object.keys(changed).length) audit(ctx.db, ctx, 'settings.update', 'settings', null, changed);
    return { ok: true, changed: Object.keys(changed) };
  }, { perm: 'admin' });
};
