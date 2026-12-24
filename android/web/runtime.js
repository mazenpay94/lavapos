// © 2026 Lava Tools — MIT License (see LICENSE)
// يشغّل خادم «نقطة البيع» نفسه (كود نسخة الحاسبة بلا تغيير) داخل متصفح مخفي على الهاتف.
// N = جسر جافا: ملفات القاعدة داخل مساحة التطبيق، والطلبات من خادم محلي على 127.0.0.1، والإنترنت للتحديث والدعم فقط.
'use strict';
(function () {
  const N = window.N; const B = window.__BUNDLE; const mods = window.__MODS;
  const DATA = '/pos/data';
  const cache = {};
  const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  const unb64 = (t) => { const s = atob(t); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) u[i] = s.charCodeAt(i); return u; };
  const later = (f) => Promise.resolve().then(f);

  // ===== مكتبات صغيرة =====
  function load(name) { // buffer وbase64 وieee754 وpath من npm كما هي
    if (cache[name]) return cache[name].exports;
    const m = { exports: {} }; cache[name] = m;
    mods[name].call(m.exports, m.exports, (n) => load(`npm:${n.replace(/\/$/, '')}`), m);
    return m.exports;
  }
  const { Buffer } = load('npm:buffer');
  const path = load('npm:path-browserify');
  const err = (code, p) => Object.assign(new Error(`${code}: ${p}`), { code });

  // ===== الملفات: ‎/pos/app من داخل التطبيق (قراءة فقط)، و‎/pos/data على الهاتف =====
  const real = (p) => { const f = path.resolve('/', String(p)); return f === DATA ? '' : f.startsWith(`${DATA}/`) ? f.slice(DATA.length + 1) : null; };
  const inApp = (p) => { const f = path.resolve('/', String(p)); return Object.prototype.hasOwnProperty.call(B, f) ? f : null; };
  const need = (p) => { const r = real(p); if (r === null) throw err('EACCES', p); return r; };
  const ck = (r, p) => { if (r === false || r < 0) throw err('EIO', p); return r; };
  function stat(p) {
    const a = inApp(p);
    if (a) return { size: B[a].length, isFile: () => true, isDirectory: () => false, mtime: new Date(0), mtimeMs: 0 };
    const r = real(p); const s = r === null ? '' : N.stat(r);
    if (!s) throw err('ENOENT', p);
    const [k, size, ms] = s.split('|');
    return { size: Number(size), isFile: () => k === 'f', isDirectory: () => k === 'd', mtime: new Date(Number(ms)), mtimeMs: Number(ms) };
  }
  const exists = (p) => { try { stat(p); return true; } catch (_) { return false; } };
  const u8 = (d) => (typeof d === 'string' ? Buffer.from(d) : new Uint8Array(d.buffer || d, d.byteOffset || 0, d.byteLength));
  const CH = 768 * 1024;
  const fs = {
    constants: { F_OK: 0, R_OK: 4, W_OK: 2, O_RDONLY: 0, O_RDWR: 2, O_CREAT: 64 },
    existsSync: exists, statSync: stat, lstatSync: stat,
    accessSync: (p) => { stat(p); },
    openSync(p, flags) {
      const f = typeof flags === 'number' ? ((flags & 3) === 0 ? 'r' : (flags & 64) ? 'a+' : 'r+') : (flags || 'r');
      if (f === 'r' && exists(p) && stat(p).isDirectory()) return -7; // sqlite يفتح المجلد ليثبّته على القرص: لا حاجة
      const fd = N.open(need(p), f);
      if (fd < 0) throw err('ENOENT', p);
      return fd;
    },
    closeSync(fd) { if (fd !== -7) N.close(fd); },
    fstatSync: (fd) => ({ size: N.size(fd) }),
    readSync(fd, buf, off, len, pos) {
      if (off && typeof off === 'object') ({ offset: off = 0, length: len = buf.byteLength - off, position: pos } = off);
      const d = unb64(N.read(fd, Number(pos || 0), len)); u8(buf).set(d, off || 0); return d.length;
    },
    writeSync(fd, buf, off, len, pos) {
      if (off && typeof off === 'object') ({ offset: off = 0, length: len, position: pos } = off);
      const a = u8(buf); const o = off || 0; const l = len === undefined || len === null ? a.length - o : len;
      ck(N.write(fd, pos === undefined || pos === null ? -1 : Number(pos), b64(a.subarray(o, o + l))), 'write'); return l;
    },
    fsyncSync(fd) { if (fd !== -7) ck(N.sync(fd), 'fsync'); },
    ftruncateSync(fd, n) { ck(N.truncate(fd, Number(n)), 'truncate'); },
    readFileSync(p, enc) {
      const a = inApp(p); let out;
      if (a) out = typeof B[a] === 'string' ? Buffer.from(B[a]) : Buffer.from(B[a]);
      else {
        const { size } = stat(p); const fd = fs.openSync(p, 'r'); out = Buffer.alloc(size);
        try { for (let i = 0; i < size; i += CH) fs.readSync(fd, out, i, Math.min(CH, size - i), i); } finally { fs.closeSync(fd); }
      }
      const e = typeof enc === 'string' ? enc : enc && enc.encoding;
      return e ? out.toString(e) : out;
    },
    writeFileSync(p, d) {
      const a = u8(d); const fd = fs.openSync(p, 'w');
      try { for (let i = 0; i < a.length; i += CH) fs.writeSync(fd, a, i, Math.min(CH, a.length - i), i); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    },
    readdirSync(p) {
      const f = path.resolve('/', String(p)); const r = real(f);
      if (r !== null) return JSON.parse(N.list(r));
      return [...new Set(Object.keys(B).filter((k) => k.startsWith(`${f}/`)).map((k) => k.slice(f.length + 1).split('/')[0]))];
    },
    mkdirSync(p, o) { const r = need(p); if (!(o && o.recursive) && exists(p)) throw err('EEXIST', p); ck(N.mkdir(r), p); },
    rmdirSync(p) { if (!exists(p)) throw err('ENOENT', p); ck(N.rm(need(p)), p); },
    unlinkSync(p) { if (!exists(p)) throw err('ENOENT', p); ck(N.rm(need(p)), p); },
    rmSync(p, o) { if (!exists(p)) { if (o && o.force) return; throw err('ENOENT', p); } ck(N.rm(need(p)), p); },
    renameSync(a, b) { ck(N.rename(need(a), need(b)), a); },
    copyFileSync(a, b) { ck(N.copy(need(a), need(b)), a); },
    createWriteStream(p) {
      const on = {}; const fd = fs.openSync(p, 'w'); let at = 0;
      return {
        on(e, f) { on[e] = f; return this; },
        write(c) { try { fs.writeSync(fd, c, 0, c.length, at); at += c.length; } catch (e) { if (on.error) on.error(e); } return true; },
        end() { fs.closeSync(fd); later(() => on.finish && on.finish()); },
      };
    },
    // التنزيل: جافا ترسل الملف من القرص مباشرة
    createReadStream: (p) => ({ on() { return this; }, destroy() {}, pipe(res) { res.sendPath(need(p)); return res; } }),
    promises: {},
  };

  // ===== التشفير =====
  const K = new Uint32Array(64); const H0 = new Uint32Array(8);
  (function () { let n = 2; let i = 0; const fr = (x) => ((x - Math.floor(x)) * 4294967296) >>> 0; while (i < 64) { let p = true; for (let d = 2; d * d <= n; d += 1) if (n % d === 0) { p = false; break; } if (p) { if (i < 8) H0[i] = fr(Math.sqrt(n)); K[i] = fr(Math.cbrt(n)); i += 1; } n += 1; } }());
  const W = new Uint32Array(64);
  function sha256(m) {
    const h = H0.slice(); const l = m.length; const t = new Uint8Array(((l + 72) >> 6) << 6); t.set(m); t[l] = 128;
    const v = new DataView(t.buffer); v.setUint32(t.length - 8, Math.floor(l / 536870912)); v.setUint32(t.length - 4, (l << 3) >>> 0);
    for (let o = 0; o < t.length; o += 64) {
      for (let i = 0; i < 16; i += 1) W[i] = v.getUint32(o + i * 4);
      for (let i = 16; i < 64; i += 1) { const a = W[i - 15]; const b = W[i - 2]; W[i] = W[i - 16] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ (a >>> 3)) + W[i - 7] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ (b >>> 10)); }
      let [a, b, c, d, e, f, g, q] = h;
      for (let i = 0; i < 64; i += 1) {
        const x = (q + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        const y = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        q = g; g = f; f = e; e = (d + x) | 0; d = c; c = b; b = a; a = (x + y) | 0;
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += q;
    }
    const r = new Uint8Array(32); const rv = new DataView(r.buffer); h.forEach((x, i) => rv.setUint32(i * 4, x)); return r;
  }
  const cat = (a, b) => { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; };
  function hmac(k, m) { const p = new Uint8Array(64); p.set(k.length > 64 ? sha256(k) : k); return sha256(cat(p.map((x) => x ^ 0x5c), sha256(cat(p.map((x) => x ^ 0x36), m)))); }
  function pbkdf1(pw, salt, len) { // دورة واحدة كما يطلب scrypt
    const out = new Uint8Array(len);
    for (let i = 1, o = 0; o < len; i += 1, o += 32) out.set(hmac(pw, cat(salt, new Uint8Array([i >>> 24, i >>> 16, i >>> 8, i]))).subarray(0, Math.min(32, len - o)), o);
    return out;
  }
  function salsa(b) { // متغيرات محلية لا مصفوفة: أسرع مرات
    let t; let x0 = b[0], x1 = b[1], x2 = b[2], x3 = b[3], x4 = b[4], x5 = b[5], x6 = b[6], x7 = b[7], x8 = b[8], x9 = b[9], x10 = b[10], x11 = b[11], x12 = b[12], x13 = b[13], x14 = b[14], x15 = b[15];
    for (let i = 0; i < 4; i += 1) {
      t = (x0 + x12) | 0; x4 ^= (t << 7) | (t >>> 25); t = (x4 + x0) | 0; x8 ^= (t << 9) | (t >>> 23); t = (x8 + x4) | 0; x12 ^= (t << 13) | (t >>> 19); t = (x12 + x8) | 0; x0 ^= (t << 18) | (t >>> 14);
      t = (x5 + x1) | 0; x9 ^= (t << 7) | (t >>> 25); t = (x9 + x5) | 0; x13 ^= (t << 9) | (t >>> 23); t = (x13 + x9) | 0; x1 ^= (t << 13) | (t >>> 19); t = (x1 + x13) | 0; x5 ^= (t << 18) | (t >>> 14);
      t = (x10 + x6) | 0; x14 ^= (t << 7) | (t >>> 25); t = (x14 + x10) | 0; x2 ^= (t << 9) | (t >>> 23); t = (x2 + x14) | 0; x6 ^= (t << 13) | (t >>> 19); t = (x6 + x2) | 0; x10 ^= (t << 18) | (t >>> 14);
      t = (x15 + x11) | 0; x3 ^= (t << 7) | (t >>> 25); t = (x3 + x15) | 0; x7 ^= (t << 9) | (t >>> 23); t = (x7 + x3) | 0; x11 ^= (t << 13) | (t >>> 19); t = (x11 + x7) | 0; x15 ^= (t << 18) | (t >>> 14);
      t = (x0 + x3) | 0; x1 ^= (t << 7) | (t >>> 25); t = (x1 + x0) | 0; x2 ^= (t << 9) | (t >>> 23); t = (x2 + x1) | 0; x3 ^= (t << 13) | (t >>> 19); t = (x3 + x2) | 0; x0 ^= (t << 18) | (t >>> 14);
      t = (x5 + x4) | 0; x6 ^= (t << 7) | (t >>> 25); t = (x6 + x5) | 0; x7 ^= (t << 9) | (t >>> 23); t = (x7 + x6) | 0; x4 ^= (t << 13) | (t >>> 19); t = (x4 + x7) | 0; x5 ^= (t << 18) | (t >>> 14);
      t = (x10 + x9) | 0; x11 ^= (t << 7) | (t >>> 25); t = (x11 + x10) | 0; x8 ^= (t << 9) | (t >>> 23); t = (x8 + x11) | 0; x9 ^= (t << 13) | (t >>> 19); t = (x9 + x8) | 0; x10 ^= (t << 18) | (t >>> 14);
      t = (x15 + x14) | 0; x12 ^= (t << 7) | (t >>> 25); t = (x12 + x15) | 0; x13 ^= (t << 9) | (t >>> 23); t = (x13 + x12) | 0; x14 ^= (t << 13) | (t >>> 19); t = (x14 + x13) | 0; x15 ^= (t << 18) | (t >>> 14);
    }
    b[0] = (b[0] + x0) | 0; b[1] = (b[1] + x1) | 0; b[2] = (b[2] + x2) | 0; b[3] = (b[3] + x3) | 0; b[4] = (b[4] + x4) | 0; b[5] = (b[5] + x5) | 0; b[6] = (b[6] + x6) | 0; b[7] = (b[7] + x7) | 0; b[8] = (b[8] + x8) | 0; b[9] = (b[9] + x9) | 0; b[10] = (b[10] + x10) | 0; b[11] = (b[11] + x11) | 0; b[12] = (b[12] + x12) | 0; b[13] = (b[13] + x13) | 0; b[14] = (b[14] + x14) | 0; b[15] = (b[15] + x15) | 0;
  }
  function scryptSync(pwd, salt, len) { // N=16384 r=8 p=1 (قيم نود الافتراضية)
    const NN = 16384; const pw = u8(pwd); const b = pbkdf1(pw, u8(salt), 1024); const X = new Int32Array(256); const dv = new DataView(b.buffer);
    for (let i = 0; i < 256; i += 1) X[i] = dv.getInt32(i * 4, true);
    const V = new Int32Array(NN * 256); const Y = new Int32Array(256); const T = new Int32Array(16);
    const mix = () => {
      for (let j = 0; j < 16; j += 1) T[j] = X[240 + j];
      for (let i = 0; i < 16; i += 1) { const o = i * 16; for (let j = 0; j < 16; j += 1) T[j] ^= X[o + j]; salsa(T); const d = ((i & 1) * 8 + (i >> 1)) * 16; for (let j = 0; j < 16; j += 1) Y[d + j] = T[j]; }
      X.set(Y);
    };
    for (let i = 0; i < NN; i += 1) { V.set(X, i * 256); mix(); }
    for (let i = 0; i < NN; i += 1) { const j = (X[240] & (NN - 1)) * 256; for (let k = 0; k < 256; k += 1) X[k] ^= V[j + k]; mix(); }
    for (let i = 0; i < 256; i += 1) dv.setInt32(i * 4, X[i], true);
    return Buffer.from(pbkdf1(pw, b, len));
  }
  const crypto = {
    scryptSync,
    randomBytes: (n) => Buffer.from(window.crypto.getRandomValues(new Uint8Array(n))),
    randomFillSync: (a) => { window.crypto.getRandomValues(u8(a)); return a; },
    timingSafeEqual: (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i += 1) d |= a[i] ^ b[i]; return d === 0; },
    createHash: () => { let a = new Uint8Array(0); return { update(d) { a = cat(a, u8(d)); return this; }, digest: (e) => { const r = Buffer.from(sha256(a)); return e ? r.toString(e) : r; } }; },
    verify: () => false, // تحديث الهاتف ملف APK يتحقق أندرويد من توقيعه
  };

  // ===== قاعدة البيانات: SQLite نفسه (WebAssembly) على ملف حقيقي داخل التطبيق =====
  let SQL = null; let compiled = null;
  const reg = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry((s) => { try { if (!s.isFinalized && s.database.isOpen) s.finalize(); } catch (_) { /* أُغلقت */ } }) : null;
  class Stmt {
    constructor(s) { this.s = s; if (reg) reg.register(this, s); }
    run(...p) { try { return this.s.run(p); } finally { this.s._reset(); } }
    get(...p) { try { const r = this.s.get(p); return r === null ? undefined : r; } finally { this.s._reset(); } }
    all(...p) { try { return this.s.all(p); } finally { this.s._reset(); } }
  }
  class DatabaseSync {
    constructor(file) {
      fs.rmSync(`${file}.lock`, { recursive: true, force: true }); // قفل باقٍ من إغلاق مفاجئ: لا يفتح الملف غيرنا
      this.db = new SQL.Database(file);
      this.db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA cache_size = -16000');
    }
    exec(q) { this.db.exec(q); }
    prepare(q) { return new Stmt(this.db.prepare(q)); }
    close() { this.db.close(); }
  }

  // ===== الطلبات =====
  let handler = null;
  function reqOf(id, meta) {
    const on = {}; let sent = false; let dest = null; let dead = false;
    const flush = () => {
      if (sent) return; sent = true;
      later(() => {
        for (let i = 0; i < meta.len && !dead; i += CH) { const c = Buffer.from(unb64(N.body(id, i, CH))); (on.data || []).forEach((f) => f(c)); if (dest && !dead) dest.write(c); }
        if (dead) return;
        (on.end || []).forEach((f) => f()); if (dest) dest.end();
      });
    };
    return {
      method: meta.method, url: meta.url, headers: meta.headers,
      on(e, f) { (on[e] = on[e] || []).push(f); if (e === 'end') flush(); return this; },
      pipe(d) { dest = d; flush(); return d; }, destroy() { dead = true; },
    };
  }
  function resOf(id) {
    const on = {}; const h = {}; let st = 200; let parts = [];
    const r = {
      headersSent: false, writableEnded: false,
      on(e, f) { on[e] = f; return r; },
      setHeader(k, v) { h[k] = v; },
      writeHead(s, x) { st = s; Object.assign(h, x || {}); r.headersSent = true; return r; },
      write(c) { parts.push(u8(c)); return true; },
      end(c) { if (r.writableEnded) return; if (c) parts.push(u8(c)); done((x) => N.respond(id, st, x, b64(parts.length === 1 ? parts[0] : new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))))))); },
      sendPath(p) { done((x) => N.respondFile(id, st, x, p)); },
      destroy() { if (!r.writableEnded) { st = 500; parts = []; r.end(); } },
    };
    const done = (send) => { r.writableEnded = true; r.headersSent = true; const x = {}; Object.keys(h).forEach((k) => { x[k] = String(h[k]); }); send(JSON.stringify(x)); parts = []; later(() => on.close && on.close()); };
    return r;
  }
  window.__req = (id) => { try { const m = JSON.parse(N.request(id)); handler(reqOf(id, m), resOf(id)); } catch (e) { console.error('req', e); N.respond(id, 500, '{}', ''); } };
  const http = { createServer: (f) => { handler = f; return { listen: (p, h, cb) => { cb(); N.ready(); }, close() {} }; } };

  // ===== الإنترنت عبر جافا (التحديث ورسالة الدعم فقط) =====
  const calls = {}; let seq = 0;
  window.__net = (id, status, body) => { const c = calls[id]; delete calls[id]; if (c) c(status, body); };
  const viaNet = (go) => new Promise((ok, no) => { seq += 1; const id = seq; calls[id] = (s, b) => (s > 0 ? ok({ status: s, body: b }) : no(new Error('offline'))); go(id); });
  async function fetch(url, o) {
    const r = await viaNet((id) => N.net(id, String(url), (o && o.method) || 'GET', (o && o.body) || ''));
    const t = new TextDecoder().decode(unb64(r.body));
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => JSON.parse(t), text: async () => t };
  }
  const phone = {
    fetch,
    apk: (url, sha) => viaNet((id) => N.apk(id, String(url), sha)).then((r) => r.status === 200),
    install: () => N.install(),
    publish: (p) => { try { return N.publish(need(p)); } catch (_) { return false; } },
  };

  // ===== نظام الوحدات =====
  const T = (id) => ({ id, unref() { return this; }, ref() { return this; } });
  const setT = (f, ms, ...a) => T(window.setTimeout(f, ms, ...a)); const setI = (f, ms, ...a) => T(window.setInterval(f, ms, ...a));
  const proc = {
    env: { LAVA_DATA_DIR: DATA, LAVA_PORT: String(N.port()) }, platform: 'linux', argv: ['node'], versions: {}, on() {}, cwd: () => '/pos',
    exit: () => N.restart(), hrtime: { bigint: () => BigInt(Math.round(performance.now() * 1e6)) },
  };
  const node = {
    fs, path, crypto, http, phone, buffer: { Buffer }, os: { networkInterfaces: () => ({}), EOL: '\n' }, util: { promisify: (f) => f },
    zlib: { gunzipSync() { throw new Error('zlib'); }, deflateRaw() { throw new Error('zlib'); } }, stream: {},
    get sqlite() { return { DatabaseSync }; },
  };
  function requireFrom(dir) {
    return (n) => {
      const k = n.replace(/^node:/, '');
      if (!/^[./]/.test(n)) { if (k in node) return node[k]; throw new Error(`لا توجد وحدة ${n}`); }
      const p = path.resolve(dir, n); const f = [p, `${p}.js`, `${p}/index.js`].find((x) => mods[x]);
      if (!f) throw new Error(`لا يوجد ملف ${p}`);
      if (cache[f]) return cache[f].exports;
      const m = { exports: {} }; cache[f] = m; const d = path.dirname(f);
      mods[f].call(m.exports, m.exports, requireFrom(d), m, f, d, proc, Buffer, setT, setI, fetch);
      return m.exports;
    };
  }
  async function boot() {
    const wasm = unb64(window.__WASM); window.__WASM = null;
    compiled = await WebAssembly.compile(wasm);
    const WA = Object.create(WebAssembly);
    WA.Module = function (b) { return b.byteLength > 100000 ? compiled : new WebAssembly.Module(b); };
    const m = { exports: {} };
    const rq = (n) => (/fs$/.test(n) ? { ...fs, readFileSync: () => wasm } : node[n.replace(/^node:/, '')]);
    mods['npm:sqlite'].call(m.exports, m.exports, rq, m, '/s/x.js', '/s', proc, Buffer, WA);
    SQL = m.exports;
    fs.mkdirSync(DATA, { recursive: true });
    requireFrom('/pos/app/server')('./main.js');
  }
  boot().catch((e) => { console.error(e); N.failed(String((e && e.stack) || e)); });
}());
