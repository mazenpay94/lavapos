// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// النظام: معلومات، نسخ احتياطي، تحديث البرنامج بملف موقّع
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { bad, notFound } = require('../http');
const { getSetting, setSetting, audit } = require('../lib/util');
const backup = require('../lib/backup');
const updater = require('../lib/updater');
const fullcopy = require('../lib/fullcopy');

// مجلد يختاره المدير (فلاش أو قرص آخر): موجود ويُكتب فيه وخارج مجلد البيانات
function checkDir(ctx, dir) {
  if (!path.isAbsolute(dir)) throw bad('اكتب المسار كاملاً، مثل D:\\نسخ لافا');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw bad('المجلد غير موجود — أنشئه أولاً أو صِل الفلاش');
  const probe = path.join(dir, `.lava-test-${Date.now()}`);
  try { fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe); } catch (_) { throw bad('لا يمكن الكتابة في هذا المجلد'); }
  if (path.resolve(dir).startsWith(path.resolve(ctx.DATA_DIR))) throw bad('اختر مجلداً خارج مجلد البرنامج (فلاش أو قرص آخر)');
}

function sendDownload(ctx, f) {
  const st = fs.statSync(f);
  ctx.streamed = true;
  return new Promise((resolve) => {
    ctx.res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': st.size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(f))}`,
      'Cache-Control': 'no-store',
    });
    const rs = fs.createReadStream(f);
    rs.on('error', () => { ctx.res.destroy(); resolve(); });
    ctx.res.on('close', () => { rs.destroy(); resolve(); });
    rs.pipe(ctx.res);
  });
}

const UPDATE_PUBLIC_KEY = fs.readFileSync(path.join(__dirname, '..', 'update_public.pem'), 'utf8');

function cmpVersion(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

// ملف التحديث: gzip( JSON {manifest, files, signature} ) — التوقيع Ed25519 على النسخة والملاحظات وبصمات الملفات
function readPackage(buf) {
  let pkg;
  try { pkg = JSON.parse(zlib.gunzipSync(buf).toString('utf8')); } catch (_) { throw bad('ملف التحديث غير صالح'); }
  if (!pkg || pkg.app !== 'lava-pos' || !pkg.version || !pkg.files || !pkg.signature) throw bad('ملف التحديث لا يخص هذا البرنامج');
  const list = Object.keys(pkg.files).sort().map((f) => `${f}:${crypto.createHash('sha256').update(Buffer.from(pkg.files[f], 'base64')).digest('hex')}`);
  const signed = Buffer.from(`${pkg.app}\n${pkg.version}\n${JSON.stringify(String(pkg.notes || ''))}\n${list.join('\n')}`);
  const ok = crypto.verify(null, signed, UPDATE_PUBLIC_KEY, Buffer.from(pkg.signature, 'base64'));
  if (!ok) throw bad('توقيع ملف التحديث غير صحيح — لا يُثبَّت');
  return pkg;
}

// نسخة خاصة (طلبات زبون بعينه): version.json داخل الحزمة الموقّعة يحمل edition = رمز نسخة ذلك الزبون.
// النسخة الخاصة لا تقبل إلا حزمتها، والعامة لا تقبل حزمة غيرها ⇒ لا التحديث العام يمسح التعديل ولا تعديل زبون يصل لغيره
function editionOf(pkg) {
  try { return String(JSON.parse(Buffer.from(pkg.files['version.json'], 'base64').toString('utf8')).edition || ''); } catch (_) { throw bad('ملف التحديث ناقص'); }
}
function checkEdition(ctx, pkg) {
  const mine = String(ctx.VERSION.edition || '');
  const theirs = editionOf(pkg);
  if (theirs === mine) return;
  if (!mine && theirs === updater.copyId(ctx)) return; // أول تحويل لنسخته الخاصة
  throw bad(mine ? 'برنامجك نسخة خاصة، وهذا الملف ليس تحديثها' : 'ملف التحديث هذا مخصص لمحل آخر');
}

// يُكتب كاملاً بمجلد مؤقت ثم يُسمّى app_next بخطوة واحدة (انقطاع الكهرباء أثناء الكتابة لا يترك تحديثاً ناقصاً)،
// ومعه قائمة الملفات وأحجامها ليتحقق المشغّل قبل التبديل
function stagePackage(ctx, pkg) {
  const next = path.join(ctx.ROOT_DIR, 'app_next');
  const tmp = path.join(ctx.ROOT_DIR, 'app_next_tmp');
  fs.rmSync(tmp, { recursive: true, force: true });
  const sizes = {};
  const write = (full, buf) => {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const fd = fs.openSync(full, 'w');
    try { fs.writeSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  };
  for (const [rel, b64] of Object.entries(pkg.files)) {
    const full = path.resolve(tmp, rel);
    if (!full.startsWith(tmp + path.sep)) throw bad('ملف التحديث غير صالح');
    const buf = Buffer.from(b64, 'base64');
    write(full, buf);
    sizes[path.relative(tmp, full).split(path.sep).join('/')] = buf.length;
  }
  if (!sizes['server/main.js'] || !sizes['version.json']) throw bad('ملف التحديث ناقص');
  write(path.join(tmp, '.complete.json'), Buffer.from(JSON.stringify({ version: pkg.version, sizes })));
  fs.rmSync(next, { recursive: true, force: true });
  fs.renameSync(tmp, next);
}

module.exports = (r) => {
  r.post('/api/support', (ctx) => updater.support(ctx, ctx.body || {}));
  r.get('/api/system/info', (ctx) => ({
    version: ctx.VERSION.version,
    build: ctx.VERSION.build,
    driver: ctx.driverKind,
    port: ctx.port,
    lan: ctx.lanAddresses().map((a) => `http://${a}:${ctx.port}`),
    data_dir: ctx.DATA_DIR,
    backups: backup.list(ctx.DATA_DIR).slice(0, 30).map((b) => b.name),
  }));

  // ===== النسخ الاحتياطي =====
  r.get('/api/system/backups', (ctx) => {
    let last = null;
    try { last = JSON.parse(getSetting(ctx.db, 'backup_dir2_last', '') || 'null'); } catch (_) { /* ignore */ }
    return {
      rows: backup.list(ctx.DATA_DIR), dir: backup.backupDir(ctx.DATA_DIR), dir2: getSetting(ctx.db, 'backup_dir2', ''), dir2_last: last,
      full: { ...fullcopy.conf(ctx), path: fullcopy.dirOf(ctx), rows: fullcopy.list(ctx), busy: fullcopy.busy() },
    };
  }, { perm: 'admin' });

  r.post('/api/system/backup', (ctx) => {
    const file = backup.manual(ctx.db, ctx.DATA_DIR);
    audit(ctx.db, ctx, 'system.backup', 'system', null, path.basename(file));
    let last = null;
    try { last = JSON.parse(getSetting(ctx.db, 'backup_dir2_last', '') || 'null'); } catch (_) { /* ignore */ }
    return { ok: true, file: path.basename(file), dir2_last: getSetting(ctx.db, 'backup_dir2', '') ? last : null };
  }, { perm: 'admin' });

  r.get('/api/system/backups/:name/download', (ctx) => {
    const f = backup.fileOf(ctx.DATA_DIR, ctx.params.name);
    if (!f) throw notFound('النسخة غير موجودة');
    return sendDownload(ctx, f);
  }, { perm: 'admin' });

  // نسخة كاملة للبرنامج (البرنامج + البيانات بملف واحد): يومية تلقائية وعند الطلب
  r.put('/api/system/full-backup', (ctx) => {
    const dir = String(ctx.body.dir || '').trim();
    const hour = Number(ctx.body.hour);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) throw bad('اختر الساعة');
    if (dir) checkDir(ctx, dir);
    setSetting(ctx.db, 'full_backup_on', ctx.body.on ? '1' : '');
    setSetting(ctx.db, 'full_backup_hour', String(hour));
    setSetting(ctx.db, 'full_backup_dir', dir);
    audit(ctx.db, ctx, 'system.full_backup_set', 'system', null, { on: !!ctx.body.on, hour, dir });
    fullcopy.tick(ctx); // عند التفعيل تُؤخذ أول نسخة مباشرة
    return { ok: true };
  }, { perm: 'admin' });

  r.post('/api/system/full-backup', async (ctx) => {
    let x;
    try { x = await fullcopy.run(ctx, false); } catch (e) { throw bad(`تعذّر أخذ النسخة: ${e.message}`); }
    audit(ctx.db, ctx, 'system.full_backup', 'system', null, x.file);
    return { ok: true, ...x };
  }, { perm: 'admin' });

  r.get('/api/system/full-backups/:name/download', (ctx) => {
    const f = fullcopy.fileOf(ctx, ctx.params.name);
    if (!f) throw notFound('النسخة غير موجودة');
    return sendDownload(ctx, f);
  }, { perm: 'admin' });

  // مجلد نسخ إضافي (فلاش أو قرص ثانٍ) — فارغ = إلغاء
  r.put('/api/system/backup-dir', (ctx) => {
    const dir = String(ctx.body.dir || '').trim();
    if (dir) checkDir(ctx, dir);
    setSetting(ctx.db, 'backup_dir2', dir);
    setSetting(ctx.db, 'backup_dir2_last', '');
    audit(ctx.db, ctx, 'system.backup_dir', 'system', null, dir);
    // نسخة فورية للمجلد الجديد للتأكد
    if (dir) backup.manual(ctx.db, ctx.DATA_DIR);
    let last = null;
    try { last = JSON.parse(getSetting(ctx.db, 'backup_dir2_last', '') || 'null'); } catch (_) { /* ignore */ }
    return { ok: true, dir2_last: last };
  }, { perm: 'admin' });

  // استرجاع نسخة من القائمة
  r.post('/api/system/backups/:name/restore', (ctx) => {
    const f = backup.fileOf(ctx.DATA_DIR, ctx.params.name);
    if (!f) throw notFound('النسخة غير موجودة');
    try { backup.stageRestore(ctx.db, ctx.DATA_DIR, f, ctx.DB); } catch (e) { throw bad(e.message); }
    audit(ctx.db, ctx, 'system.restore', 'system', null, path.basename(f));
    ctx.restart();
    return { ok: true, boot: ctx.BOOT };
  }, { perm: 'admin' });

  // استرجاع من ملف (الجسم = بايتات الملف، يُكتب مباشرة للقرص)
  r.post('/api/system/restore/upload', async (ctx) => {
    const tmp = path.join(ctx.DATA_DIR, 'restore_upload.tmp');
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(tmp);
      let size = 0;
      ctx.req.on('data', (c) => { size += c.length; if (size > 8 * 1024 * 1024 * 1024) { ctx.req.destroy(); reject(bad('الملف كبير جداً')); } });
      ctx.req.on('error', reject);
      ws.on('error', reject);
      ws.on('finish', resolve);
      ctx.req.pipe(ws);
    });
    try {
      if (!fs.statSync(tmp).size) throw new Error('الملف فارغ');
      backup.stageRestore(ctx.db, ctx.DATA_DIR, tmp, ctx.DB);
    } catch (e) {
      throw bad(e.message);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    audit(ctx.db, ctx, 'system.restore', 'system', null, String(ctx.query.name || 'upload'));
    ctx.restart();
    return { ok: true, boot: ctx.BOOT };
  }, { perm: 'admin', stream: true });

  // تحديث من ملف يرفعه الأدمن (الجسم = بايتات الملف)
  r.post('/api/system/update/upload', (ctx) => {
    const pkg = readPackage(ctx.rawBody);
    checkEdition(ctx, pkg);
    if (cmpVersion(pkg.version, ctx.VERSION.version) <= 0 && !ctx.query.force) {
      throw bad(`نسخة الملف ${pkg.version} ليست أحدث من النسخة الحالية ${ctx.VERSION.version}`);
    }
    // نسخة احتياطية للبيانات قبل التحديث
    ctx.db.backupTo(path.join(ctx.DATA_DIR, 'backups', `lava-before-${pkg.version}.db`));
    stagePackage(ctx, pkg);
    audit(ctx.db, ctx, 'system.update', 'system', null, { from: ctx.VERSION.version, to: pkg.version });
    ctx.restart();
    return { ok: true, version: pkg.version, notes: pkg.notes || '' };
  }, { perm: 'admin' });

  // ===== التحديث التلقائي =====
  r.get('/api/system/update/state', (ctx) => updater.state(ctx));
  r.post('/api/system/update/check', (ctx) => updater.check(ctx), { perm: 'admin' });
  r.post('/api/system/update/install', (ctx) => {
    if (!updater.install(ctx, ctx)) throw bad('لا توجد نسخة جديدة جاهزة');
    return { ok: true, version: updater.state(ctx).ready };
  }, { perm: 'admin' });

  r.get('/api/system/audit', (ctx) => ({
    rows: ctx.db.all(`SELECT a.*, u.full_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE (? = '' OR a.entity = ?) AND (? = 0 OR a.entity_id = ?) ORDER BY a.id DESC LIMIT 300`,
    ctx.query.entity || '', ctx.query.entity || '', Number(ctx.query.entity_id || 0), Number(ctx.query.entity_id || 0)),
  }), { perm: 'admin' });
};

module.exports.readPackage = readPackage;
module.exports.checkEdition = checkEdition;
module.exports.stagePackage = stagePackage;
module.exports.cmpVersion = cmpVersion;
