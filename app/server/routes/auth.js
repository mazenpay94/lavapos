// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
const auth = require('../auth');
const { bad, HttpError } = require('../http');
const { str, getSetting, setSetting, audit } = require('../lib/util');
const crypto = require('crypto');

// رمز الاسترجاع: يُحفظ مشفّراً (بصمته فقط)، ويظهر مرة واحدة عند إنشائه
function newRecovery(db) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const c = [...crypto.randomBytes(12)].map((x) => A[x % 32]).join('');
  setSetting(db, 'recovery_hash', auth.hashPassword(c));
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;
}
const tries = { n: 0, until: 0 };

module.exports = (r) => {
  // حالة البرنامج: هل يحتاج إنشاء حساب الأدمن الأول؟
  r.get('/api/auth/status', (ctx) => {
    const users = ctx.db.val('SELECT COUNT(*) FROM users');
    return {
      needs_setup: users === 0,
      company_name: getSetting(ctx.db, 'company_name'),
      version: ctx.VERSION.version,
      boot: ctx.BOOT,
      user: ctx.user ? auth.publicUser(ctx.user) : null,
    };
  }, { public: true });

  // أول تشغيل: إنشاء الأدمن
  r.post('/api/auth/setup', (ctx) => {
    if (ctx.db.val('SELECT COUNT(*) FROM users') > 0) throw bad('الحساب الأول موجود مسبقاً');
    const username = str(ctx.body.username);
    const password = String(ctx.body.password || '');
    if (username.length < 3) throw bad('اسم المستخدم 3 أحرف على الأقل');
    if (password.length < 4) throw bad('كلمة المرور 4 أحرف على الأقل');
    const { id } = ctx.db.run("INSERT INTO users (username, full_name, pass_hash, role, perms) VALUES (?, ?, ?, 'admin', '[]')",
      username, str(ctx.body.full_name) || username, auth.hashPassword(password));
    if (str(ctx.body.company_name)) setSetting(ctx.db, 'company_name', str(ctx.body.company_name).slice(0, 80));
    const token = auth.createSession(ctx.db, id);
    ctx.res.setHeader('Set-Cookie', `lava_pos_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
    return { token, user: auth.publicUser(ctx.db.get('SELECT * FROM users WHERE id = ?', id)), recovery_code: newRecovery(ctx.db) };
  }, { public: true });

  // نسيت كلمة السر: رمز الاسترجاع المحفوظ عند المحل ⇐ كلمة سر جديدة للمدير، ورمز جديد بدل المستعمل
  r.post('/api/auth/recover', (ctx) => {
    if (Date.now() < tries.until) throw bad('محاولات كثيرة — انتظر دقيقة ثم أعد المحاولة');
    const code = str(ctx.body.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const pw = String(ctx.body.password || '');
    if (pw.length < 4) throw bad('كلمة المرور 4 أحرف على الأقل');
    if (!auth.checkPassword(code, getSetting(ctx.db, 'recovery_hash', ''))) {
      tries.n += 1;
      if (tries.n >= 5) { tries.n = 0; tries.until = Date.now() + 60000; }
      throw bad('رمز الاسترجاع غير صحيح');
    }
    tries.n = 0;
    const u = ctx.db.get("SELECT * FROM users WHERE role = 'admin' ORDER BY active DESC, id LIMIT 1");
    if (!u) throw bad('لا يوجد حساب مدير');
    const recovery = ctx.db.tx(() => {
      ctx.db.run('UPDATE users SET pass_hash = ?, active = 1 WHERE id = ?', auth.hashPassword(pw), u.id);
      ctx.db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
      return newRecovery(ctx.db);
    });
    audit(ctx.db, null, 'auth.recover', 'user', u.id);
    return { ok: true, username: u.username, recovery_code: recovery };
  }, { public: true });

  r.post('/api/auth/recovery-code', (ctx) => {
    const u = ctx.db.get('SELECT * FROM users WHERE id = ?', ctx.user.id);
    if (!auth.checkPassword(String(ctx.body.password || ''), u.pass_hash)) throw bad('كلمة المرور غير صحيحة');
    audit(ctx.db, ctx, 'auth.recovery_code', 'user', u.id);
    return { recovery_code: newRecovery(ctx.db) };
  }, { perm: 'admin' });

  r.post('/api/auth/login', (ctx) => {
    const u = ctx.db.get('SELECT u.*, r.perms AS role_perms, r.name AS role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.username = ? AND u.active = 1', str(ctx.body.username));
    if (!u || !auth.checkPassword(String(ctx.body.password || ''), u.pass_hash)) {
      throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
    }
    const token = auth.createSession(ctx.db, u.id);
    ctx.res.setHeader('Set-Cookie', `lava_pos_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
    return { token, user: auth.publicUser(u) };
  }, { public: true });

  r.post('/api/auth/logout', (ctx) => {
    if (ctx.token) ctx.db.run('DELETE FROM sessions WHERE token = ?', ctx.token);
    ctx.res.setHeader('Set-Cookie', 'lava_pos_sid=; Path=/; Max-Age=0');
    return { ok: true };
  }, { public: true });

  r.get('/api/auth/me', (ctx) => ({ user: auth.publicUser(ctx.user) }));

  r.post('/api/auth/password', (ctx) => {
    const u = ctx.db.get('SELECT * FROM users WHERE id = ?', ctx.user.id);
    if (!auth.checkPassword(String(ctx.body.old_password || ''), u.pass_hash)) throw bad('كلمة المرور الحالية غير صحيحة');
    const pw = String(ctx.body.new_password || '');
    if (pw.length < 4) throw bad('كلمة المرور 4 أحرف على الأقل');
    ctx.db.run('UPDATE users SET pass_hash = ? WHERE id = ?', auth.hashPassword(pw), u.id);
    return { ok: true };
  });
};
