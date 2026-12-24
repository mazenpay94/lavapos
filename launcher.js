// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// مشغّل نظام نقطة البيع: يشغّل الخادم، يطبّق التحديث المجهّز، ويعيد التشغيل بعده، ويفتح النافذة
const { fork, exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = __dirname;
const APP = path.join(ROOT, 'app');
const NEXT = path.join(ROOT, 'app_next');
const LOGS = path.join(ROOT, 'data', 'logs');
fs.mkdirSync(LOGS, { recursive: true });
const logFile = path.join(LOGS, 'server.log');

function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.join(' ')}\n`;
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.1`);
    fs.appendFileSync(logFile, line);
  } catch (_) { /* ignore */ }
}

function readPort() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'port.json'), 'utf8'));
    return Number(cfg.port) || 8686;
  } catch (_) { return Number(process.env.LAVA_PORT || 8686); }
}

// ===== التحديث الآمن =====
// النسخة الجديدة تُجرَّب: إن لم تعمل (3 محاولات أو 5 دقائق) يرجع المشغّل للنسخة السابقة وحده ويتجاهل تلك النسخة
const DATA = path.join(ROOT, 'data');
const ROLLBACK = path.join(DATA, 'rollback');
const STATE = path.join(DATA, 'update_state.json');
const FAILED = path.join(DATA, 'update_failed.json');
const DB_FILES = ['lava.db', 'lava.db-wal', 'lava.db-shm'];
const READY_MS = Number(process.env.LAVA_READY_MS) || 5 * 60 * 1000;
const STABLE_MS = Number(process.env.LAVA_STABLE_MS) || 60 * 1000;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const saveState = (s) => { try { if (s) fs.writeFileSync(STATE, JSON.stringify(s)); else fs.rmSync(STATE, { force: true }); } catch (e) { log('state write failed:', e.message); } };
const sleep = (n) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n);

// الويندوز (مضاد الفيروسات أو الفهرسة) قد يمسك المجلد لحظات ⇒ نعيد المحاولة
function move(from, to) {
  for (let i = 0; ; i += 1) {
    try { fs.renameSync(from, to); return; } catch (e) { if (i >= 20) throw e; sleep(500); }
  }
}

function completePackage(dir) {
  const c = readJson(path.join(dir, '.complete.json'));
  if (!c || !c.sizes || !c.sizes['server/main.js']) return null;
  for (const [rel, size] of Object.entries(c.sizes)) {
    try { if (fs.statSync(path.join(dir, rel)).size !== size) return null; } catch (_) { return null; }
  }
  return c;
}

const prevDirs = () => fs.readdirSync(ROOT).filter((d) => d.startsWith('app_prev_')).map((d) => ({ d: path.join(ROOT, d), t: fs.statSync(path.join(ROOT, d)).mtimeMs })).sort((a, b) => b.t - a.t);

// انقطعت الكهرباء بين خطوتي التبديل: نكمل بالجديدة إن كانت سليمة، وإلا نرجع السابقة
function recoverApp() {
  if (fs.existsSync(path.join(APP, 'server', 'main.js'))) return;
  const s = readJson(STATE);
  const last = s && s.prev && fs.existsSync(path.join(ROOT, s.prev)) ? path.join(ROOT, s.prev) : (prevDirs()[0] || {}).d;
  const src = completePackage(NEXT) ? NEXT : last;
  if (!src) return;
  fs.rmSync(APP, { recursive: true, force: true });
  move(src, APP);
  if (src !== NEXT) saveState(null);
  log('recovered app folder from', src);
}

function applyStagedUpdate() {
  if (!fs.existsSync(NEXT)) return;
  const pkg = completePackage(NEXT);
  if (!pkg) { log('staged update incomplete, ignored'); try { fs.rmSync(NEXT, { recursive: true, force: true }); } catch (_) { /* ignore */ } return; }
  try {
    const from = readJson(path.join(APP, 'version.json')).version;
    // نسخة من البيانات كما هي قبل النسخة الجديدة (البرنامج متوقف هنا)
    fs.rmSync(ROLLBACK, { recursive: true, force: true });
    fs.mkdirSync(ROLLBACK, { recursive: true });
    for (const f of DB_FILES) if (fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(DATA, f), path.join(ROLLBACK, f));
    const prev = `app_prev_${from}`;
    fs.rmSync(path.join(ROOT, prev), { recursive: true, force: true });
    saveState({ from, to: pkg.version, prev, fails: 0, starting: false, ran: false });
    move(APP, path.join(ROOT, prev));
    try { move(NEXT, APP); } catch (e) { move(path.join(ROOT, prev), APP); throw e; }
    fs.utimesSync(path.join(ROOT, prev), new Date(), new Date());
    log('update applied', from, '->', pkg.version);
    // نحتفظ بآخر 3 نسخ سابقة فقط
    prevDirs().slice(3).forEach((o) => fs.rmSync(o.d, { recursive: true, force: true }));
  } catch (e) {
    if (fs.existsSync(path.join(NEXT, 'server', 'main.js'))) saveState(null);
    log('update apply failed:', e.message);
  }
}

// رجوع للنسخة السابقة. البيانات تُرجع فقط إن لم تعمل النسخة الجديدة أبداً (فلم يُدخل أحد شيئاً بعدها)
function rollback(s, why) {
  const prev = path.join(ROOT, s.prev);
  if (!fs.existsSync(path.join(prev, 'server', 'main.js'))) { log('rollback impossible, previous missing'); saveState(null); return; }
  log('rolling back', s.to, '->', s.from, why);
  const bad = path.join(ROOT, 'app_failed');
  try {
    fs.rmSync(bad, { recursive: true, force: true });
    move(APP, bad);
    move(prev, APP);
    if (!s.ran && fs.existsSync(path.join(ROLLBACK, 'lava.db'))) {
      for (const f of DB_FILES) {
        fs.rmSync(path.join(DATA, f), { force: true });
        if (fs.existsSync(path.join(ROLLBACK, f))) fs.copyFileSync(path.join(ROLLBACK, f), path.join(DATA, f));
      }
    }
    fs.writeFileSync(FAILED, JSON.stringify({ version: s.to, at: new Date().toISOString(), why }));
    saveState(null);
  } catch (e) {
    log('rollback failed:', e.message);
    recoverApp();
  }
}

// قبل كل تشغيل لنسخة لم تثبت بعد
function checkTrial() {
  const s = readJson(STATE);
  if (!s) return null;
  if ((readJson(path.join(APP, 'version.json')) || {}).version !== s.to) { saveState(null); return null; }
  if (s.starting) s.fails += 1; // التشغيل السابق لم يصل للجاهزية
  if (s.fails >= 3) { rollback(s, 'did not start'); return null; }
  s.starting = true;
  saveState(s);
  return s;
}

function openWindow(port) {
  if (process.env.LAVA_NO_BROWSER || process.platform !== 'win32') return;
  const url = `http://localhost:${port}/`;
  // نافذة مستقلة بلا شريط عناوين (Edge أو Chrome)، وإلا المتصفح الافتراضي
  exec(`start "" msedge --app=${url} --window-size=1400,900`, (err) => {
    if (err) exec(`start "" chrome --app=${url}`, (err2) => { if (err2) exec(`start "" ${url}`); });
  });
}

function alreadyRunning(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/auth/status', timeout: 1500 }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve(res.statusCode === 200 && d.includes('needs_setup')));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

let opened = false;
let crashes = 0;
let current = null;

// الإيقاف يغلق الخادم معه
for (const sig of ['SIGTERM', 'SIGINT', 'SIGBREAK']) {
  process.on(sig, () => { if (current) current.kill(); setTimeout(() => process.exit(0), 500); });
}

function start() {
  recoverApp();
  applyStagedUpdate();
  const trial = checkTrial();
  let hung = null;
  let stable = null;
  const child = fork(path.join(APP, 'server', 'main.js'), [], {
    cwd: ROOT,
    env: { ...process.env, LAVA_DATA_DIR: path.join(ROOT, 'data') },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    execArgv: ['--no-warnings'],
  });
  current = child;
  if (trial) {
    hung = setTimeout(() => { log('new version did not become ready in time'); trial.fails = 99; saveState(trial); child.kill('SIGKILL'); }, READY_MS);
  }
  child.stdout.on('data', (d) => log(String(d).trim()));
  child.stderr.on('data', (d) => log('ERR', String(d).trim()));
  child.on('message', (m) => {
    if (m && m.type === 'ready') {
      if (!trial) crashes = 0;
      if (trial) {
        clearTimeout(hung);
        trial.starting = false;
        trial.ran = true;
        saveState(trial);
        stable = setTimeout(() => { saveState(null); crashes = 0; log('version confirmed', trial.to); }, STABLE_MS);
      }
      try { fs.writeFileSync(path.join(ROOT, 'data', 'port.json'), JSON.stringify({ port: m.port })); } catch (_) { /* ignore */ }
      if (!opened) { opened = true; openWindow(m.port); }
    }
  });
  child.on('exit', (code) => {
    log('server exited with code', code);
    clearTimeout(hung);
    clearTimeout(stable);
    if (code === 42) { start(); return; } // تحديث أو إعادة تشغيل مطلوبة
    if (code === 0) process.exit(0);
    crashes += 1;
    const st = trial && readJson(STATE);
    if (st) { if (st.fails < 3) st.fails += 1; st.starting = false; saveState(st); if (st.fails >= 3) crashes = 0; }
    if (crashes > 5) { log('too many crashes, giving up'); process.exit(1); }
    setTimeout(start, 3000);
  });
}

(async () => {
  const port = readPort();
  if (await alreadyRunning(port)) {
    // البرنامج شغّال: نفتح النافذة فقط
    openWindow(port);
    setTimeout(() => process.exit(0), 1500);
    return;
  }
  try { fs.writeFileSync(path.join(ROOT, 'data', 'launcher.pid'), String(process.pid)); } catch (_) { /* ignore */ }
  start();
})();
