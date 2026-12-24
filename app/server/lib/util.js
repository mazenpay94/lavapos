// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
const { bad } = require('../http');

const int = (v, d = 0) => {
  if (v === undefined || v === null || String(v).trim() === '') return d;
  const n = Number(String(v).replace(/[,\s٬]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : d;
};
const num = (v, d = 0) => {
  if (v === undefined || v === null || String(v).trim() === '') return d;
  const n = Number(String(v).replace(/[,\s٬]/g, ''));
  return Number.isFinite(n) ? n : d;
};
const str = (v) => String(v ?? '').trim();
const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);

// تدوير لفوق لأقرب 500 (سعر الكارتون دائماً مضاعف 500)
const ceil500 = (n) => Math.ceil(Math.round(n) / 500) * 500;

function normPhone(p) {
  let s = String(p || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^0-9]/g, '');
  if (s.startsWith('00964')) s = s.slice(5);
  if (s.startsWith('964')) s = s.slice(3);
  if (s && !s.startsWith('0')) s = `0${s}`;
  return s;
}

function need(v, msg) {
  if (v === undefined || v === null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) throw bad(msg);
  return v;
}

function nowLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const today = () => nowLocal().slice(0, 10);

function getSetting(db, key, dflt = '') {
  const v = db.val('SELECT value FROM settings WHERE key = ?', key);
  return v === null || v === undefined ? dflt : v;
}
function setSetting(db, key, value) {
  db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value ?? ''));
}

function audit(db, ctx, action, entity, entityId, details) {
  db.run('INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?)',
    ctx && ctx.user ? ctx.user.id : null, action, entity || null, entityId || null,
    details === undefined ? null : (typeof details === 'string' ? details : JSON.stringify(details)));
}

// تقسيم الصفحات
function paging(q, dflt = 50, max = 500) {
  const limit = Math.min(Math.max(int(q.limit, dflt), 1), max);
  const page = Math.max(int(q.page, 1), 1);
  return { limit, offset: (page - 1) * limit, page };
}

// بحث عربي: توحيد الألف والتاء والياء للمطابقة
function arNorm(s) {
  return String(s || '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْـ]/g, '').toLowerCase().trim();
}

module.exports = {
  int, num, str, bool, ceil500, normPhone, need, nowLocal, today, getSetting, setSetting, audit, paging, arNorm,
};
