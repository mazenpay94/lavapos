// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// نسخة كاملة للبرنامج: ملف مضغوط واحد فيه البرنامج كله مع البيانات — يُفك على أي حاسبة ويعمل وحده بنفس الحسابات.
// تُؤخذ كل يوم بالساعة المختارة (وإن كانت الحاسبة مطفأة وقتها فعند أول تشغيل بعدها)، ويبقى آخر 7 نسخ يومية. كله محلي.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { getSetting, setSetting } = require('./util');

const deflate = promisify(zlib.deflateRaw);
const NAME_RE = /^LavaPOS-full-[\w.-]+\.zip$/;
const AUTO_RE = /^LavaPOS-full-\d{4}-\d{2}-\d{2}\.zip$/;
const KEEP = 7;
let running = null;

const pad = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function conf(ctx) {
  let last = null;
  try { last = JSON.parse(getSetting(ctx.db, 'full_backup_last', '') || 'null'); } catch (_) { /* ignore */ }
  const h = Number(getSetting(ctx.db, 'full_backup_hour', '20'));
  return {
    on: getSetting(ctx.db, 'full_backup_on', '') === '1',
    hour: Number.isInteger(h) && h >= 0 && h <= 23 ? h : 20,
    dir: getSetting(ctx.db, 'full_backup_dir', '') || '',
    last,
  };
}
const dirOf = (ctx) => conf(ctx).dir || path.join(ctx.ROOT_DIR, 'full-backups');

function list(ctx) {
  const dir = dirOf(ctx);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => NAME_RE.test(f)).map((f) => {
    const st = fs.statSync(path.join(dir, f));
    return { name: f, size: st.size, at: st.mtime.toISOString(), kind: AUTO_RE.test(f) ? 'auto' : 'manual' };
  }).sort((a, b) => (a.at < b.at ? 1 : -1));
}
function fileOf(ctx, name) {
  const f = path.join(dirOf(ctx), String(name || ''));
  return NAME_RE.test(String(name || '')) && fs.existsSync(f) ? f : null;
}

// ملفات البرنامج نفسها فقط (بلا السجلات والنسخ القديمة)
function programFiles(root) {
  const out = [];
  const walk = (rel) => {
    const full = path.join(root, rel);
    if (fs.statSync(full).isDirectory()) { for (const n of fs.readdirSync(full)) walk(`${rel}/${n}`); } else out.push({ name: rel, file: full });
  };
  for (const n of fs.readdirSync(root)) if (['runtime', 'app', 'launcher.js'].includes(n) || /\.(vbs|txt)$/i.test(n)) walk(n);
  return out;
}

// كاتب ZIP صغير (يكتب ملفاً ملفاً للقرص)
async function writeZip(target, files) {
  const fh = await fs.promises.open(target, 'w');
  const central = [];
  let pos = 0;
  const put = async (b) => { await fh.write(b); pos += b.length; };
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  try {
    for (const f of files) {
      const raw = await fs.promises.readFile(f.file);
      const data = await deflate(raw, { level: 6 });
      const name = Buffer.from(`LavaPOS/${f.name}`, 'utf8');
      const head = Buffer.alloc(26);
      head.writeUInt16LE(20, 0); head.writeUInt16LE(0x0800, 2); head.writeUInt16LE(8, 4);
      head.writeUInt16LE(time, 6); head.writeUInt16LE(date, 8);
      head.writeUInt32LE(zlib.crc32(raw) >>> 0, 10); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(raw.length, 18);
      head.writeUInt16LE(name.length, 22);
      const offset = pos;
      await put(Buffer.concat([Buffer.from('504b0304', 'hex'), head, name]));
      await put(data);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); head.copy(c, 6, 0, 26); c.writeUInt32LE(offset, 42);
      central.push(Buffer.concat([c, name]));
    }
    const dir = Buffer.concat(central);
    const start = pos;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(start, 16);
    await put(dir);
    await put(end);
    await fh.sync();
  } finally { await fh.close(); }
}

async function create(ctx, name) {
  const dir = dirOf(ctx);
  if (!conf(ctx).dir) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(dir)) throw new Error('مجلد النسخ غير موجود (هل الفلاش موصول؟)');
  const snap = path.join(ctx.DATA_DIR, 'full_snapshot.tmp');
  const part = path.join(dir, `${name}.part`);
  const target = path.join(dir, name);
  try {
    ctx.db.backupTo(snap);
    await writeZip(part, [...programFiles(ctx.ROOT_DIR), { name: 'data/lava.db', file: snap }]);
    fs.renameSync(part, target);
  } finally {
    fs.rmSync(snap, { force: true });
    fs.rmSync(part, { force: true });
  }
  return { file: name, size: fs.statSync(target).size };
}

function run(ctx, auto) {
  if (running) return running;
  const now = new Date();
  const name = auto ? `LavaPOS-full-${day(now)}.zip` : `LavaPOS-full-${day(now)}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.zip`;
  running = create(ctx, name).then((r) => {
    setSetting(ctx.db, 'full_backup_last', JSON.stringify({ ok: true, at: new Date().toISOString(), auto: !!auto, ...r }));
    if (auto) {
      const olds = list(ctx).filter((x) => x.kind === 'auto').map((x) => x.name).sort();
      olds.slice(0, Math.max(0, olds.length - KEEP)).forEach((n) => fs.rmSync(path.join(dirOf(ctx), n), { force: true }));
    }
    return r;
  }).catch((e) => {
    const error = /ENOSPC/.test(String(e.code || e.message)) ? 'القرص ممتلئ' : String(e.message || e).slice(0, 200);
    setSetting(ctx.db, 'full_backup_last', JSON.stringify({ ok: false, at: new Date().toISOString(), auto: !!auto, error }));
    throw new Error(error);
  }).finally(() => { running = null; });
  return running;
}

// آخر موعد مضى: اليوم بالساعة المختارة، أو أمس إن لم تحن بعد
function due(ctx) {
  const c = conf(ctx);
  if (!c.on) return false;
  const slot = new Date();
  slot.setHours(c.hour, 0, 0, 0);
  if (slot > new Date()) slot.setDate(slot.getDate() - 1);
  const done = getSetting(ctx.db, 'full_backup_auto_at', '');
  return !done || new Date(done) < slot;
}
async function tick(ctx) {
  if (running || !due(ctx)) return;
  try { await run(ctx, true); setSetting(ctx.db, 'full_backup_auto_at', new Date().toISOString()); } catch (e) { console.error('[full-backup]', e.message); }
}
function startLoop(ctx) {
  const every = Number(process.env.LAVA_FULL_EVERY_MS) || 5 * 60 * 1000; // الفاشلة تُعاد بعد 5 دقائق
  setTimeout(() => { tick(ctx); setInterval(() => tick(ctx), every); }, Math.min(every, 60 * 1000));
}

module.exports = {
  conf, dirOf, list, fileOf, run, tick, startLoop, busy: () => !!running,
};
