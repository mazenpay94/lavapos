// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// نظام نقطة البيع — الخادم المحلي
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DB, migrate, driverKind } = require('./db');
const {
  Router, HttpError, readBody, sendJson, serveStatic, parseCookies,
} = require('./http');
const auth = require('./auth');
const updater = require('./lib/updater');
const backup = require('./lib/backup');
const fullcopy = require('./lib/fullcopy');

const APP_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(APP_DIR, '..');
const DATA_DIR = path.resolve(process.env.LAVA_DATA_DIR || path.join(ROOT_DIR, 'data'));
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'version.json'), 'utf8'));

fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'lava.db');
// استرجاع نسخة احتياطية مجهّزة (قبل فتح القاعدة)
try {
  if (backup.applyPending(DATA_DIR, DB_FILE)) console.log('[restore] استُرجعت النسخة الاحتياطية');
} catch (e) { console.error('[restore]', e.message); }
const db = new DB(DB_FILE);
const applied = migrate(db, path.join(__dirname, 'migrations'));
if (applied.length) console.log('[db] migrations:', applied.join(', '));

const ctxBase = {
  db, DB, APP_DIR, ROOT_DIR, DATA_DIR, VERSION, driverKind, BOOT: Date.now().toString(36),
};

const router = new Router();
const modules = ['auth', 'settings', 'users', 'products', 'customers', 'inventory', 'shop', 'pos', 'purchases', 'finance', 'reports', 'records', 'system', 'import'];
for (const m of modules) {
  const f = path.join(__dirname, 'routes', `${m}.js`);
  // eslint-disable-next-line global-require, import/no-dynamic-require
  require(f)(router, ctxBase);
}

const PORT = Number(process.env.LAVA_PORT || db.val("SELECT value FROM settings WHERE key = 'server_port'") || 8686);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const { pathname } = url;
  try {
    if (!pathname.startsWith('/api/')) {
      if (!serveStatic(PUBLIC_DIR, req, res, pathname)) {
        res.writeHead(404); res.end('not found');
      }
      return;
    }
    const m = router.match(req.method, pathname);
    if (!m) throw new HttpError(404, 'مسار غير معروف');
    updater.activity(req.method, pathname);
    const cookies = parseCookies(req.headers.cookie);
    const token = req.headers['x-session'] || cookies.lava_pos_sid;
    const user = auth.sessionUser(db, token);
    const ctx = {
      ...ctxBase, req, res, url, query: Object.fromEntries(url.searchParams), params: m.params, user, token,
    };
    if (!m.route.opts.public && !user) throw new HttpError(401, 'انتهت الجلسة، سجّل الدخول من جديد');
    if (m.route.opts.perm) auth.requirePerm(ctx, m.route.opts.perm);
    if (req.method !== 'GET' && m.route.opts.stream) ctx.body = {};
    else if (req.method !== 'GET') {
      const raw = await readBody(req);
      ctx.rawBody = raw;
      const ct = String(req.headers['content-type'] || '');
      if (ct.includes('application/json') && raw.length) {
        try { ctx.body = JSON.parse(raw.toString('utf8')); } catch (_) { throw new HttpError(400, 'بيانات غير صالحة'); }
      } else ctx.body = {};
    } else ctx.body = {};
    const out = await m.route.handler(ctx);
    if (ctx.streamed || res.writableEnded || res.headersSent) return;
    sendJson(res, 200, out === undefined ? { ok: true } : out);
  } catch (e) {
    if (res.writableEnded || res.headersSent) { try { res.end(); } catch (_) { /* ignore */ } return; }
    if (e instanceof HttpError) {
      sendJson(res, e.status, { error: e.message, ...(e.extra || {}) });
    } else {
      console.error('[error]', req.method, pathname, e);
      const msg = /SQLITE_BUSY|database is locked/i.test(String(e && e.message)) ? 'قاعدة البيانات مشغولة، أعد المحاولة' : `خطأ داخلي: ${e && e.message}`;
      sendJson(res, 500, { error: msg });
    }
  }
});

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}
ctxBase.lanAddresses = lanAddresses;
ctxBase.port = PORT;

// نسخة احتياطية تلقائية يومية (تحتفظ بآخر 30) + نسخة للمجلد الإضافي إن ضُبط
function autoBackup() {
  try { backup.daily(db, DATA_DIR); } catch (e) { console.error('[backup]', e.message); }
}
setTimeout(autoBackup, 20 * 1000);
setInterval(autoBackup, 60 * 60 * 1000);

const HOST = process.env.LAVA_HOST || '0.0.0.0';
updater.startLoop(ctxBase);
fullcopy.startLoop(ctxBase);

server.listen(PORT, HOST, () => {
  console.log(`[lava] v${VERSION.version} (${driverKind}) http://localhost:${PORT}  LAN: ${lanAddresses().map((a) => `http://${a}:${PORT}`).join(' ')}`);
  if (process.send) process.send({ type: 'ready', port: PORT });
});

function shutdown(code) {
  server.close();
  db.close();
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
ctxBase.restart = () => setTimeout(() => shutdown(42), 300);
