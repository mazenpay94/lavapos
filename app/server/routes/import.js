// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// استيراد البيانات القديمة من ملف إكسل A-Z (المواد، المخزن، الزبائن) — معاينة ثم استيراد
const fs = require('fs');
const { bad, sendFile } = require('../http');
const az = require('../lib/az_import');

module.exports = (r) => {
  // قالب الرفع (نفس أعمدة ملف A-Z)
  r.get('/api/import/az/template', (ctx) => {
    sendFile(ctx.res, az.template(), 'قالب-رفع-البيانات-القديمة.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }, { perm: 'admin' });

  // الجسم = بايتات الملف؛ لا يدخل شيء للبرنامج هنا
  r.post('/api/import/az/preview', (ctx) => {
    const buf = ctx.rawBody;
    if (!buf || !buf.length) throw bad('اختر الملف');
    let data;
    try { data = az.parse(buf); } catch (e) { throw bad(e.message); }
    const p = az.plan(ctx.db, data);
    const name = String(ctx.query.name || '').slice(0, 120);
    const token = az.savePreview(ctx.DATA_DIR, data, name);
    return {
      token, file: name, summary: p.summary, samples: p.samples,
    };
  }, { perm: 'admin' });

  r.post('/api/import/az/commit', (ctx) => {
    const pv = az.loadPreview(ctx.DATA_DIR, ctx.body.token);
    if (!pv) throw bad('انتهت المعاينة — ارفع الملف من جديد');
    const opts = { products: !!ctx.body.products, stock: !!ctx.body.stock, customers: !!ctx.body.customers };
    if (!opts.products && !opts.stock && !opts.customers) throw bad('اختر ما تريد استيراده');
    const res = az.commit(ctx.db, ctx, pv.data, opts);
    try { fs.unlinkSync(pv.path); } catch (_) { /* ignore */ }
    return res;
  }, { perm: 'admin' });
};
