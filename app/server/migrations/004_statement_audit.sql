-- تدقيق كشوفات شركات التوصيل
ALTER TABLE settlement_orders ADD COLUMN stmt_amount_iqd INTEGER;
ALTER TABLE settlement_orders ADD COLUMN stmt_fee_iqd INTEGER;
ALTER TABLE settlement_orders ADD COLUMN issue TEXT;
ALTER TABLE settlements ADD COLUMN diff_iqd INTEGER NOT NULL DEFAULT 0;
CREATE TABLE statement_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_id INTEGER REFERENCES settlements(id) ON DELETE CASCADE,
  code TEXT, amount_iqd INTEGER, fee_iqd INTEGER, net_iqd INTEGER,
  order_id INTEGER, issue TEXT, raw TEXT
);
CREATE INDEX idx_stmtlines_settlement ON statement_lines(settlement_id);
INSERT OR IGNORE INTO settings (key, value) VALUES ('stmt_map_ALBARQ', ''), ('stmt_map_PRIME', '');
