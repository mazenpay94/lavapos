// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
const auth = require('../auth');
const { bad, notFound } = require('../http');
const { str, audit } = require('../lib/util');

module.exports = (r) => {
  r.get('/api/users', (ctx) => ({
    users: ctx.db.all('SELECT u.id, u.username, u.full_name, u.role, u.role_id, r.name AS role_name, u.perms, u.active, u.created_at FROM users u LEFT JOIN roles r ON r.id = u.role_id ORDER BY u.id')
      .map((u) => ({ ...u, perms: JSON.parse(u.perms || '[]') })),
    roles: ctx.db.all('SELECT * FROM roles ORDER BY name').map((x) => ({ ...x, perms: JSON.parse(x.perms || '[]') })),
    permissions: auth.PERMISSIONS.map(([key, label]) => ({ key, label })),
  }), { perm: 'admin' });

  // الأدوار: الأدمن يحدد اسم الدور وصلاحياته
  const cleanPerms = (list) => (Array.isArray(list) ? list : []).filter((p) => auth.PERMISSIONS.some((x) => x[0] === p));
  r.post('/api/roles', (ctx) => {
    const name = str(ctx.body.name);
    if (!name) throw bad('اسم الدور مطلوب');
    if (ctx.db.get('SELECT id FROM roles WHERE name = ?', name)) throw bad('الدور موجود');
    const { id } = ctx.db.run('INSERT INTO roles (name, perms) VALUES (?, ?)', name, JSON.stringify(cleanPerms(ctx.body.perms)));
    audit(ctx.db, ctx, 'role.create', 'role', id, { name, perms: ctx.body.perms });
    return { id };
  }, { perm: 'admin' });
  r.put('/api/roles/:id', (ctx) => {
    const id = Number(ctx.params.id);
    const name = str(ctx.body.name);
    if (!name) throw bad('اسم الدور مطلوب');
    if (ctx.db.get('SELECT id FROM roles WHERE name = ? AND id <> ?', name, id)) throw bad('الاسم مستعمل لدور آخر');
    ctx.db.run('UPDATE roles SET name = ?, perms = ? WHERE id = ?', name, JSON.stringify(cleanPerms(ctx.body.perms)), id);
    audit(ctx.db, ctx, 'role.update', 'role', id, { name, perms: ctx.body.perms });
    return { ok: true };
  }, { perm: 'admin' });
  r.del('/api/roles/:id', (ctx) => {
    const id = Number(ctx.params.id);
    const n = ctx.db.val('SELECT COUNT(*) FROM users WHERE role_id = ?', id);
    if (n) throw bad(`الدور مستعمل لـ${n} مستخدم`);
    ctx.db.run('DELETE FROM roles WHERE id = ?', id);
    audit(ctx.db, ctx, 'role.delete', 'role', id);
    return { ok: true };
  }, { perm: 'admin' });

  // قائمة مختصرة لكل المستخدمين (للفلاتر)
  r.get('/api/users/brief', (ctx) => ({ users: ctx.db.all('SELECT id, full_name, username FROM users ORDER BY full_name') }));

  r.post('/api/users', (ctx) => {
    const b = ctx.body;
    const username = str(b.username);
    if (username.length < 3) throw bad('اسم المستخدم 3 أحرف على الأقل');
    if (String(b.password || '').length < 4) throw bad('كلمة المرور 4 أحرف على الأقل');
    if (ctx.db.get('SELECT id FROM users WHERE username = ?', username)) throw bad('اسم المستخدم مستعمل');
    const perms = (Array.isArray(b.perms) ? b.perms : []).filter((p) => auth.PERMISSIONS.some((x) => x[0] === p));
    const { id } = ctx.db.run('INSERT INTO users (username, full_name, pass_hash, role, perms, role_id) VALUES (?, ?, ?, ?, ?, ?)',
      username, str(b.full_name) || username, auth.hashPassword(b.password), b.role === 'admin' ? 'admin' : 'staff', JSON.stringify(perms), Number(b.role_id) || null);
    audit(ctx.db, ctx, 'user.create', 'user', id, { username });
    return { id };
  }, { perm: 'admin' });

  r.put('/api/users/:id', (ctx) => {
    const id = Number(ctx.params.id);
    const u = ctx.db.get('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw notFound();
    const b = ctx.body;
    const role = b.role === 'admin' ? 'admin' : 'staff';
    const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
    if (u.role === 'admin' && (role !== 'admin' || !active)) {
      const admins = ctx.db.val("SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1 AND id <> ?", id);
      if (admins === 0) throw bad('لا يمكن إزالة آخر أدمن');
    }
    const perms = (Array.isArray(b.perms) ? b.perms : JSON.parse(u.perms || '[]')).filter((p) => auth.PERMISSIONS.some((x) => x[0] === p));
    ctx.db.run('UPDATE users SET full_name = ?, role = ?, perms = ?, active = ?, role_id = ? WHERE id = ?',
      str(b.full_name) || u.full_name, role, JSON.stringify(perms), active, b.role_id !== undefined ? (Number(b.role_id) || null) : u.role_id, id);
    if (b.password) {
      if (String(b.password).length < 4) throw bad('كلمة المرور 4 أحرف على الأقل');
      ctx.db.run('UPDATE users SET pass_hash = ? WHERE id = ?', auth.hashPassword(b.password), id);
      ctx.db.run('DELETE FROM sessions WHERE user_id = ?', id);
    }
    if (!active) ctx.db.run('DELETE FROM sessions WHERE user_id = ?', id);
    audit(ctx.db, ctx, 'user.update', 'user', id, { role, active, perms });
    return { ok: true };
  }, { perm: 'admin' });
};
