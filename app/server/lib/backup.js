// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// النسخ الاحتياطي والاسترجاع
// - النسخ في مجلد البيانات/backups، ونسخة إضافية اختيارية لمجلد ثانٍ (فلاش/قرص آخر).
// - الاسترجاع لا يستبدل الملف المفتوح: يُجهَّز restore_pending.db ثم يُعاد التشغيل،
//   وعند الإقلاع (قبل فتح القاعدة) يُبدَّل الملف (ضروري على الويندوز لأن الملف المفتوح مقفول).
const fs = require('fs');
const path = require('path');
const { getSetting, setSetting } = require('./util');

const NAME_RE = /^lava-[\w.-]+\.db$/;
const AUTO_RE = /^lava-\d{4}-\d{2}-\d{2}\.db$/;
const KEEP_AUTO = 30;
// إعدادات خاصة بهذا الجهاز لا تُؤخذ من النسخة المسترجعة
const DEVICE_KEYS = ['backup_dir2', 'backup_dir2_last', 'server_port', 'recovery_hash', 'full_backup_on', 'full_backup_hour', 'full_backup_dir', 'full_backup_last', 'full_backup_auto_at'];

const pad = (n) => String(n).padStart(2, '0');
function localDate(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function localStamp(d = new Date()) { return `${localDate(d)}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; }

function backupDir(dataDir) { return path.join(dataDir, 'backups'); }
function pendingFile(dataDir) { return path.join(dataDir, 'restore_pending.db'); }

function kindOf(name) {
  if (AUTO_RE.test(name)) return 'auto';
  if (name.startsWith('lava-manual-')) return 'manual';
  if (name.startsWith('lava-before-restore-')) return 'restore';
  if (name.startsWith('lava-before-')) return 'update';
  return 'other';
}

function list(dataDir) {
  const dir = backupDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => NAME_RE.test(f)).map((f) => {
    const st = fs.statSync(path.join(dir, f));
    return {
      name: f, size: st.size, at: st.mtime.toISOString(), kind: kindOf(f),
    };
  }).sort((a, b) => (a.at < b.at ? 1 : -1));
}

function fileOf(dataDir, name) {
  const n = String(name || '');
  if (!NAME_RE.test(n)) return null;
  const f = path.join(backupDir(dataDir), n);
  return fs.existsSync(f) ? f : null;
}

function prune(dir) {
  const files = fs.readdirSync(dir).filter((f) => AUTO_RE.test(f)).sort();
  while (files.length > KEEP_AUTO) fs.unlinkSync(path.join(dir, files.shift()));
}

// نسخة إضافية للمجلد الثاني (إن ضُبط). تُسجَّل آخر نتيجة لعرضها بالإعدادات.
function copyExtra(db, file) {
  const dir2 = String(getSetting(db, 'backup_dir2', '') || '').trim();
  if (!dir2) return null;
  const at = new Date().toISOString();
  try {
    if (!fs.existsSync(dir2)) throw new Error('المجلد غير موجود (هل الفلاش موصول؟)');
    fs.copyFileSync(file, path.join(dir2, path.basename(file)));
    prune(dir2);
    setSetting(db, 'backup_dir2_last', JSON.stringify({ ok: true, at, file: path.basename(file) }));
    return true;
  } catch (e) {
    setSetting(db, 'backup_dir2_last', JSON.stringify({ ok: false, at, error: String(e.message || e).slice(0, 200) }));
    return false;
  }
}

function make(db, dataDir, name) {
  const file = path.join(backupDir(dataDir), name);
  db.backupTo(file);
  copyExtra(db, file);
  return file;
}

function manual(db, dataDir) { return make(db, dataDir, `lava-manual-${localStamp()}.db`); }

// يومية: واحدة لكل يوم (آخر 30)
function daily(db, dataDir) {
  const name = `lava-${localDate()}.db`;
  if (fs.existsSync(path.join(backupDir(dataDir), name))) return null;
  const file = make(db, dataDir, name);
  prune(backupDir(dataDir));
  return file;
}

// يتحقق أن الملف قاعدة بيانات لهذا البرنامج، ثم يجهّزه للاسترجاع عند الإقلاع القادم
function stageRestore(db, dataDir, srcFile, DBClass) {
  const head = Buffer.alloc(16);
  const fd = fs.openSync(srcFile, 'r');
  try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
  if (head.toString('latin1') !== 'SQLite format 3\u0000') throw new Error('الملف ليس نسخة احتياطية لهذا البرنامج');
  const pending = pendingFile(dataDir);
  for (const f of [pending, `${pending}-wal`, `${pending}-shm`]) fs.rmSync(f, { force: true });
  fs.copyFileSync(srcFile, pending);
  let t = null;
  try {
    t = new DBClass(pending);
    const ok = t.val("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('orders','products','customers','settings','users')");
    if (ok !== 5) throw new Error('الملف ليس نسخة احتياطية لهذا البرنامج');
    const chk = t.val('PRAGMA quick_check');
    if (chk !== 'ok') throw new Error('النسخة تالفة ولا يمكن استرجاعها');
    if (!t.val('SELECT COUNT(*) FROM users')) throw new Error('النسخة لا تحتوي مستخدمين');
    // إعدادات الجهاز تبقى كما هي هنا
    for (const k of DEVICE_KEYS) {
      const v = db.val('SELECT value FROM settings WHERE key = ?', k);
      if (v === null || v === undefined) t.run('DELETE FROM settings WHERE key = ?', k);
      else t.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
    }
    t.run('DELETE FROM sessions');
    t.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    t.raw.exec('PRAGMA journal_mode = DELETE');
    t.close();
    t = null;
  } catch (e) {
    if (t) t.close();
    for (const f of [pending, `${pending}-wal`, `${pending}-shm`]) fs.rmSync(f, { force: true });
    if (/SQLITE_NOTADB|not a database|file is not a database|malformed/i.test(String(e.message))) throw new Error('الملف ليس نسخة احتياطية سليمة');
    throw e;
  }
  // نسخة من الوضع الحالي قبل الاسترجاع (لو احتاج الرجوع)
  db.backupTo(path.join(backupDir(dataDir), `lava-before-restore-${localStamp()}.db`));
  return pending;
}

// عند الإقلاع قبل فتح القاعدة
function applyPending(dataDir, dbFile) {
  const pending = pendingFile(dataDir);
  if (!fs.existsSync(pending)) return false;
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
  fs.renameSync(pending, dbFile);
  for (const f of [`${pending}-wal`, `${pending}-shm`]) fs.rmSync(f, { force: true });
  return true;
}

module.exports = {
  list, fileOf, manual, daily, copyExtra, stageRestore, applyPending, backupDir, localStamp,
};
