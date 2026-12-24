// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// نسخة الهاتف من updater.js. الاتصال بالإنترنت ثلاث حالات فقط: سؤال الموقع عن رقم آخر نسخة، وتنزيلها حين يوافق المستخدم،
// ورسالة «الدعم والشكاوي» حين يضغط «إرسال». لا يُرسل أي شيء من بيانات المحل.
const { HttpError } = require('../http');
const { audit } = require('./util');
const phone = require('phone');

const SOURCE = 'https://lavapos.pages.dev/u/android.json';
const st = { ready: '', notes: '', busy: false, last_ok: '', available: '', available_notes: '' };
const copyId = () => '';
const newer = (ctx, v) => /^\d+\.\d+\.\d+$/.test(v) && require('../routes/system').cmpVersion(v, ctx.VERSION.version) > 0;

async function meta() {
  const r = await phone.fetch(SOURCE);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function peek(ctx) {
  try {
    const m = await meta(); const ok = newer(ctx, String(m.version || ''));
    st.available = ok ? m.version : ''; st.available_notes = ok ? String(m.notes || '').slice(0, 300) : '';
    return true;
  } catch (_) { return false; }
}
async function check(ctx) {
  if (st.busy) return state(ctx);
  st.busy = true;
  try {
    const m = await meta();
    st.last_ok = new Date().toISOString();
    if (newer(ctx, String(m.version || '')) && st.ready !== m.version && await phone.apk(new URL(String(m.file), SOURCE), String(m.sha256))) {
      st.ready = m.version; st.notes = String(m.notes || '');
      audit(ctx.db, null, 'system.update.ready', 'system', null, { from: ctx.VERSION.version, to: m.version, notes: st.notes });
    }
  } catch (_) { /* بلا إنترنت: يُعاد لاحقاً */ } finally { st.busy = false; }
  return state(ctx);
}
function state(ctx) {
  return {
    current: ctx.VERSION.version, ready: st.ready, notes: st.notes, last_ok: st.last_ok,
    available: st.ready || st.available, available_notes: st.ready ? st.notes : st.available_notes,
  };
}
function install(ctx, user) {
  if (!st.ready) return false;
  ctx.db.backupTo(`${ctx.DATA_DIR}/backups/lava-before-${st.ready}.db`);
  audit(ctx.db, user, 'system.update', 'system', null, { from: ctx.VERSION.version, to: st.ready, notes: st.notes });
  phone.install();
  return true;
}
async function support(ctx, b) {
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const m = { phone: s(b.phone, 20), text: s(b.text, 1000), shop: s(b.shop, 60) };
  if (m.phone.length < 10) throw new HttpError(400, 'اكتب رقم الهاتف');
  if (m.text.length < 3) throw new HttpError(400, 'اكتب المشكلة أو الطلب');
  const off = () => new HttpError(503, 'تعذّر الإرسال. تأكد من الإنترنت وأعد المحاولة، ونصك باقٍ كما هو');
  let r; let j;
  try { r = await phone.fetch(new URL('support', SOURCE), { method: 'POST', body: JSON.stringify({ ...m, c: '', v: ctx.VERSION.version }) }); j = await r.json(); } catch (_) { throw off(); }
  if (!r.ok || !j.ok) { if (r.status === 400 || r.status === 429) throw new HttpError(r.status, String(j.error || 'تعذّر الإرسال').slice(0, 200)); throw off(); }
  return { ok: true };
}
function startLoop(ctx) {
  const look = async () => { const done = await peek(ctx); setTimeout(look, done ? 12 * 3600e3 : 3600e3); };
  setTimeout(look, 30000);
}
module.exports = {
  copyId, support, check, state, install, activity() {}, pingInstalled: async () => true, startLoop, SOURCE,
};
