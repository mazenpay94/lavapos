// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// البرنامج يتصل بالإنترنت بأربع حالات لا غير: رسالة «الدعم والشكاوي» حين يضغط المستخدم «إرسال» (ما كتبه فقط)،
// سؤال الموقع عن رقم آخر نسخة (بعد الفتح ثم كل 12 ساعة) ليظهر إشعار التحديث،
// وتنزيل التحديث حين يوافق المستخدم، وإشارة واحدة بعد التثبيت ليُعرف أنها ثُبّتت (لا تتكرر بعد نجاحها).
// يُرسل مع كلٍّ منها رمز النسخة ورقم الإصدار فقط (copy.json، يُكتب عند التنزيل من الموقع)؛ لا شيء من بيانات المحل أو الحاسبة.
// السؤال وحده لا ينزّل ولا يثبّت شيئاً، ولا يستقبل أوامر: الملف المقبول الوحيد هو حزمة تحديث موقّعة.
// وبلا إنترنت يعمل البرنامج كما هو بلا أي فرق.
const fs = require('fs');
const path = require('path');
const { HttpError } = require('../http');
const { audit } = require('./util');

const SOURCE = String(process.env.LAVA_UPDATE_URL || JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'update_source.json'), 'utf8')).url || '');

const st = {
  ready: '', notes: '', busy: false, last_ok: '', available: '', available_notes: '',
};
const FIRST_MS = Number(process.env.LAVA_UPDATE_FIRST_MS) || 30000;
const EVERY_MS = Number(process.env.LAVA_UPDATE_EVERY_MS) || 12 * 3600e3;

const sys = () => require('../routes/system'); // eslint-disable-line global-require
const nextDir = (ctx) => path.join(ctx.ROOT_DIR, 'app_next');
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
// نسخة فشل تشغيلها على هذه الحاسبة ورجع المشغّل عنها ⇒ لا تُعاد (تُنتظر التي بعدها)
const failed = (ctx) => (readJson(path.join(ctx.DATA_DIR, 'update_failed.json')) || {}).version || '';
// رمز هذه النسخة (يضعه موقع التنزيل بجانب launcher.js). بلا ملف ⇒ لا يُرسل شيء
function copyId(ctx) {
  const id = String((readJson(path.join(ctx.ROOT_DIR, 'copy.json')) || {}).id || '');
  return /^[a-z0-9]{6,32}$/.test(id) ? id : '';
}
function sourceUrl(ctx) {
  const u = new URL(SOURCE);
  const id = copyId(ctx);
  if (id) { u.searchParams.set('c', id); u.searchParams.set('v', ctx.VERSION.version); }
  return u.toString();
}

async function get(url, timeout) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

// يسأل عن رقم آخر نسخة فقط ليظهر الإشعار: لا ينزّل ولا يجهّز شيئاً. يرجع false إن تعذّر الاتصال
async function peek(ctx) {
  if (!SOURCE) return true;
  try {
    const meta = await (await get(sourceUrl(ctx), 20000)).json();
    const v = String(meta.version || '');
    const newer = /^\d+\.\d+\.\d+$/.test(v) && sys().cmpVersion(v, ctx.VERSION.version) > 0 && v !== failed(ctx);
    st.available = newer ? v : '';
    st.available_notes = newer ? String(meta.notes || '').slice(0, 300) : '';
    return true;
  } catch (_) { return false; }
}

// يفحص (بطلب المستخدم فقط)، وينزّل الأحدث إن وُجد. يرجع الحالة ولا يرمي خطأً عند انقطاع الإنترنت
async function check(ctx) {
  if (!SOURCE || st.busy) return state(ctx);
  st.busy = true;
  try {
    const meta = await (await get(sourceUrl(ctx), 20000)).json();
    st.last_ok = new Date().toISOString();
    const v = String(meta.version || '');
    const { cmpVersion, readPackage, stagePackage, checkEdition } = sys();
    if (/^\d+\.\d+\.\d+$/.test(v) && cmpVersion(v, ctx.VERSION.version) > 0 && cmpVersion(v, st.ready || '0.0.0') > 0 && v !== failed(ctx)) {
      const pkg = readPackage(Buffer.from(await (await get(new URL(String(meta.file), SOURCE), 10 * 60000)).arrayBuffer()));
      checkEdition(ctx, pkg);
      if (pkg.version === v) {
        stagePackage(ctx, pkg);
        st.ready = v;
        st.notes = String(pkg.notes || '');
        audit(ctx.db, null, 'system.update.ready', 'system', null, { from: ctx.VERSION.version, to: v, notes: st.notes });
      }
    }
  } catch (_) { /* بلا إنترنت أو ملف غير سليم: يُعاد بالفحص القادم */ } finally { st.busy = false; }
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
  audit(ctx.db, user, 'system.update', 'system', null, { from: ctx.VERSION.version, to: st.ready, notes: st.notes });
  ctx.restart();
  return true;
}

function activity() { /* لا تثبيت وحده ⇒ لا حاجة لتتبّع العمل */ }

// إشارة «ثُبّتت» مرة واحدة: بلا إنترنت تُعاد كل ساعة حتى تصل، ثم لا تتكرر. لا تُرسل معها أي بيانات من المحل
async function pingInstalled(ctx) {
  const id = copyId(ctx); const f = path.join(ctx.DATA_DIR, 'installed.json');
  if (!SOURCE || !id || (readJson(f) || {}).id === id) return true;
  try {
    const u = new URL('installed', SOURCE); u.searchParams.set('c', id); u.searchParams.set('v', ctx.VERSION.version);
    await get(u.toString(), 15000);
    fs.writeFileSync(f, JSON.stringify({ id, at: new Date().toISOString() }));
    return true;
  } catch (_) { return false; }
}

// رسالة دعم كتبها المستخدم وضغط «إرسال»: رقمه ونصه واسم المحل كما كتبها، ومعها رمز النسخة ورقم الإصدار. لا شيء من بيانات المحل
async function support(ctx, b) {
  const s = (v, n) => String(v ?? '').trim().slice(0, n);
  const m = { phone: s(b.phone, 20), text: s(b.text, 1000), shop: s(b.shop, 60) };
  if (m.phone.length < 10) throw new HttpError(400, 'اكتب رقم الهاتف');
  if (m.text.length < 3) throw new HttpError(400, 'اكتب المشكلة أو الطلب');
  const off = () => new HttpError(503, 'تعذّر الإرسال. تأكد من الإنترنت وأعد المحاولة، ونصك باقٍ كما هو');
  if (!SOURCE) throw off();
  let r; let j;
  try {
    r = await fetch(new URL('support', SOURCE), {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ ...m, c: copyId(ctx), v: ctx.VERSION.version }), signal: AbortSignal.timeout(20000),
    });
    j = await r.json();
  } catch (_) { throw off(); }
  if (!r.ok || !j.ok) { if (r.status === 400 || r.status === 429) throw new HttpError(r.status, String(j.error || 'تعذّر الإرسال').slice(0, 200)); throw off(); }
  return { ok: true };
}

// تُعرف أولاً إن كانت نسخة جُهّزت بطلب سابق ولم تُثبَّت (يثبّتها المشغّل عند الفتح القادم)
function startLoop(ctx) {
  const n = readJson(path.join(nextDir(ctx), 'version.json'));
  if (n && n.version && sys().cmpVersion(n.version, ctx.VERSION.version) > 0 && n.version !== failed(ctx)) st.ready = n.version;
  const tick = async () => { if (!await pingInstalled(ctx)) setTimeout(tick, 3600e3).unref(); };
  setTimeout(tick, 20000).unref();
  const look = async () => { const done = await peek(ctx); setTimeout(look, done ? EVERY_MS : Math.min(EVERY_MS, 3600e3)).unref(); };
  setTimeout(look, FIRST_MS).unref();
}

module.exports = {
  copyId, support, pingInstalled, check, state, install, activity, startLoop, SOURCE,
};
