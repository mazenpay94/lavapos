// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// موجّه HTTP بسيط بلا مكتبات: مسارات + JSON + ملفات ثابتة
const fs = require('fs');
const path = require('path');

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const bad = (msg, extra) => new HttpError(400, msg, extra);
const notFound = (msg = 'غير موجود') => new HttpError(404, msg);
const forbidden = (msg = 'لا تملك صلاحية لهذا الإجراء') => new HttpError(403, msg);
const conflict = (msg, extra) => new HttpError(409, msg, extra);

class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler, opts = {}) {
    const keys = [];
    const rx = new RegExp(`^${pattern.replace(/\/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; })}$`);
    this.routes.push({ method, rx, keys, handler, opts });
    this.sorted = null;
  }

  get(p, h, o) { this.add('GET', p, h, o); }

  post(p, h, o) { this.add('POST', p, h, o); }

  put(p, h, o) { this.add('PUT', p, h, o); }

  del(p, h, o) { this.add('DELETE', p, h, o); }

  match(method, pathname) {
    // المسارات الثابتة قبل ذات المتغيرات
    const ordered = this.sorted || (this.sorted = [...this.routes].sort((a, b) => a.keys.length - b.keys.length));
    for (const r of ordered) {
      if (r.method !== method) continue;
      const m = r.rx.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
    return null;
  }
}

function readBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'الملف كبير جداً')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendFile(res, buf, name, mime) {
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': buf.length,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(root, req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const full = path.normalize(path.join(root, rel));
  if (!full.startsWith(root)) { res.writeHead(403); res.end(); return true; }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  const ext = path.extname(full).toLowerCase();
  const buf = fs.readFileSync(full);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': buf.length,
    'Cache-Control': ext === '.html' ? 'no-store' : 'no-cache',
  });
  res.end(buf);
  return true;
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

module.exports = {
  Router, HttpError, bad, notFound, forbidden, conflict, readBody, sendJson, sendFile, serveStatic, parseCookies,
};
