// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// طبقة قاعدة البيانات: SQLite المدمج بنود (node:sqlite) على الويندوز،
// و better-sqlite3 للتجربة على السيرفر (نود 20). نفس الواجهة للاثنين.
const fs = require('fs');
const path = require('path');

let Driver = null;
let driverKind = '';
try {
  // eslint-disable-next-line global-require
  Driver = require('node:sqlite').DatabaseSync;
  driverKind = 'node:sqlite';
} catch (_) {
  // eslint-disable-next-line global-require, import/no-dynamic-require
  Driver = require(process.env.BETTER_SQLITE3_PATH || 'better-sqlite3');
  driverKind = 'better-sqlite3';
}

class DB {
  constructor(file) {
    this.file = file;
    this.raw = new Driver(file);
    this.cache = new Map();
    this.txDepth = 0;
    this.raw.exec('PRAGMA journal_mode = WAL');
    this.raw.exec('PRAGMA synchronous = NORMAL');
    this.raw.exec('PRAGMA foreign_keys = ON');
    this.raw.exec('PRAGMA busy_timeout = 8000');
    this.raw.exec('PRAGMA temp_store = MEMORY');
  }

  stmt(sql) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      if (this.cache.size > 500) this.cache.clear();
      this.cache.set(sql, s);
    }
    return s;
  }

  static norm(params) {
    return params.map((v) => {
      if (v === undefined) return null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v === 'bigint') return Number(v);
      return v;
    });
  }

  run(sql, ...params) {
    const r = this.stmt(sql).run(...DB.norm(params));
    return { changes: Number(r.changes || 0), id: Number(r.lastInsertRowid || 0) };
  }

  get(sql, ...params) {
    const r = this.stmt(sql).get(...DB.norm(params));
    return r === undefined ? null : { ...r };
  }

  all(sql, ...params) {
    return this.stmt(sql).all(...DB.norm(params)).map((r) => ({ ...r }));
  }

  val(sql, ...params) {
    const r = this.get(sql, ...params);
    if (!r) return null;
    const k = Object.keys(r)[0];
    return r[k];
  }

  exec(sql) {
    this.raw.exec(sql);
  }

  // معاملة متداخلة الآمنة: الخارجية BEGIN IMMEDIATE والداخلية SAVEPOINT
  tx(fn) {
    const depth = this.txDepth;
    const sp = `sp${depth}`;
    if (depth === 0) this.raw.exec('BEGIN IMMEDIATE');
    else this.raw.exec(`SAVEPOINT ${sp}`);
    this.txDepth += 1;
    try {
      const out = fn();
      this.txDepth -= 1;
      if (depth === 0) this.raw.exec('COMMIT');
      else this.raw.exec(`RELEASE ${sp}`);
      return out;
    } catch (e) {
      this.txDepth -= 1;
      try {
        if (depth === 0) this.raw.exec('ROLLBACK');
        else this.raw.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
      } catch (_) { /* ignore */ }
      throw e;
    }
  }

  backupTo(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.unlinkSync(file);
    this.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }

  close() {
    try { this.raw.close(); } catch (_) { /* ignore */ }
  }
}

function migrate(db, dir) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
  const done = new Set(db.all('SELECT name FROM schema_migrations').map((r) => r.name));
  const files = fs.readdirSync(dir).filter((f) => /^\d+_.+\.(sql|js)$/.test(f)).sort();
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const full = path.join(dir, f);
    db.tx(() => {
      if (f.endsWith('.sql')) db.exec(fs.readFileSync(full, 'utf8'));
      // eslint-disable-next-line global-require, import/no-dynamic-require
      else require(full)(db);
      db.run('INSERT INTO schema_migrations (name) VALUES (?)', f);
    });
    applied.push(f);
  }
  return applied;
}

module.exports = { DB, migrate, driverKind };
