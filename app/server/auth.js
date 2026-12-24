// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
const crypto = require('crypto');
const { HttpError, forbidden } = require('./http');

// كل الصلاحيات مع أسمائها (الأدمن يملكها كلها تلقائياً)
const PERMISSIONS = [
  ['pos', 'نقطة البيع'],
  ['orders.costs', 'رؤية الكلفة والربح'],
  ['products.view', 'عرض المنتجات'],
  ['products.edit', 'تعديل المنتجات والأسعار'],
  ['inventory.view', 'عرض المخزون والحركات'],
  ['inventory.manage', 'فتح الكارتون والنقل والجرد'],
  ['purchases', 'المشتريات والموردون'],
  ['finance', 'المالية والصناديق'],
  ['finance.cash', 'الإيداع والسحب من الصناديق'],
  ['commitments', 'الالتزامات'],
  ['capital', 'رأس المال والسجلات المالية'],
  ['reports', 'التقارير والأرباح'],
];

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return `s1$${salt}$${h}`;
}

function checkPassword(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3) return false;
  const h = crypto.scryptSync(String(pw), parts[1], 32);
  const want = Buffer.from(parts[2], 'hex');
  return want.length === h.length && crypto.timingSafeEqual(h, want);
}

// الصلاحيات = صلاحيات الدور الذي حدده الأدمن + أي صلاحيات إضافية للمستخدم
function userPerms(u) {
  if (!u) return [];
  if (u.role === 'admin') return PERMISSIONS.map((p) => p[0]).concat(['admin']);
  const parse = (x) => { try { return JSON.parse(x || '[]'); } catch (_) { return []; } };
  return [...new Set([...parse(u.role_perms), ...parse(u.perms)])];
}

function publicUser(u) {
  return {
    id: u.id, username: u.username, full_name: u.full_name, role: u.role, role_name: u.role === 'admin' ? 'أدمن' : (u.role_name || ''), perms: userPerms(u),
  };
}

function createSession(db, userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.run("INSERT INTO sessions (token, user_id, created_at, last_seen) VALUES (?, ?, datetime('now','localtime'), datetime('now','localtime'))", token, userId);
  return token;
}

function sessionUser(db, token) {
  if (!token) return null;
  const s = db.get(`SELECT s.token, u.*, r.perms AS role_perms, r.name AS role_name FROM sessions s JOIN users u ON u.id = s.user_id
    LEFT JOIN roles r ON r.id = u.role_id WHERE s.token = ? AND u.active = 1`, token);
  if (!s) return null;
  db.run("UPDATE sessions SET last_seen = datetime('now','localtime') WHERE token = ?", token);
  return s;
}

function requirePerm(ctx, perm) {
  if (!ctx.user) throw new HttpError(401, 'سجّل الدخول أولاً');
  if (!perm) return;
  const perms = userPerms(ctx.user);
  const list = Array.isArray(perm) ? perm : [perm];
  if (!list.some((p) => perms.includes(p))) throw forbidden();
}

function can(ctx, perm) {
  return userPerms(ctx.user).includes(perm);
}

module.exports = {
  PERMISSIONS, hashPassword, checkPassword, userPerms, publicUser, createSession, sessionUser, requirePerm, can,
};
