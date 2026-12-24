-- الأدوار يحددها الأدمن (اسم + صلاحيات)، والمستخدم يأخذ دوره
CREATE TABLE roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  perms TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
INSERT INTO roles (name, perms) VALUES
 ('مبيعات', '["orders.view","orders.create","orders.export","followup","customers","products.view","pos"]'),
 ('مخزن وتجهيز', '["orders.view","orders.prepare","followup","products.view","inventory.view","inventory.manage"]'),
 ('محاسب', '["finance","settlements","reports","customers","purchases","orders.view","orders.costs"]');
ALTER TABLE users ADD COLUMN role_id INTEGER REFERENCES roles(id);

-- الالتزامات (إيجار، رواتب، أقساط…) ودفعاتها — الرصيد يُحسب دائماً من الدورات والدفعات (لا رصيد مخزّن)
CREATE TABLE commitments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  party TEXT,
  parent_id INTEGER REFERENCES commitments(id),
  frequency TEXT NOT NULL DEFAULT 'MONTHLY',       -- MONTHLY | WEEKLY | ONE_TIME
  amount_iqd INTEGER NOT NULL DEFAULT 0,           -- مبلغ الدورة (0 = غير محدد)
  due_day INTEGER NOT NULL DEFAULT 1,              -- يوم الاستحقاق بالشهر (1–28، و«آخر الشهر» = 31) أو باليوم بالأسبوع (0–6)
  start_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  end_date TEXT,
  default_box_id INTEGER REFERENCES cash_boxes(id),
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE commitment_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  commitment_id INTEGER NOT NULL REFERENCES commitments(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  amount_iqd INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'PAYMENT',            -- PAYMENT دفعة من صندوق | ADJUST تسوية يدوية بلا صندوق
  box_id INTEGER REFERENCES cash_boxes(id),
  currency TEXT NOT NULL DEFAULT 'IQD',
  amount_currency REAL,
  cash_tx_id INTEGER,
  notes TEXT,
  user_id INTEGER
);
CREATE INDEX idx_cpayments_commitment ON commitment_payments(commitment_id);

-- تبليغات داخل البرنامج فقط (الإلغاء…) — بلا واتساب
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  ref_type TEXT, ref_id INTEGER,
  by_user INTEGER,
  read_at TEXT, read_by INTEGER
);
CREATE INDEX idx_notif_unread ON notifications(read_at);

-- لقطات رأس المال اليومية
CREATE TABLE capital_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_date TEXT NOT NULL,
  total_iqd INTEGER NOT NULL,
  details TEXT NOT NULL,
  note TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_capital_date ON capital_snapshots(record_date);
