CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',
  perms TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT, last_seen TEXT
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  user_id INTEGER, action TEXT NOT NULL, entity TEXT, entity_id INTEGER, details TEXT
);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
INSERT INTO settings (key, value) VALUES
 ('company_name', ''),
 ('company_phone', ''),
 ('company_address', ''),
 ('invoice_note', ''),
 ('usd_rate', '1500'),
 ('server_port', '8585');
