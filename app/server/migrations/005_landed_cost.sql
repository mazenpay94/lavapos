-- أي دفعة استُهلكت بأي حركة (لتوزيع مصاريف النقل بأثر رجعي على كلفة الطلبات)
CREATE TABLE batch_usage (
  movement_id INTEGER NOT NULL REFERENCES stock_movements(id) ON DELETE CASCADE,
  batch_id INTEGER NOT NULL REFERENCES inventory_batches(id),
  pieces INTEGER NOT NULL,
  piece_cost REAL NOT NULL
);
CREATE INDEX idx_usage_batch ON batch_usage(batch_id);
CREATE INDEX idx_usage_movement ON batch_usage(movement_id);
-- توزيع مصاريف (نقل/حوالة/أخرى) على بضاعة فاتورة شراء
CREATE TABLE landed_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id),
  cash_tx_id INTEGER,
  category TEXT NOT NULL DEFAULT 'TRANSPORT',
  amount_iqd INTEGER NOT NULL,
  basis TEXT NOT NULL DEFAULT 'CARTONS',          -- CARTONS | VALUE
  notes TEXT,
  user_id INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX idx_landed_invoice ON landed_allocations(invoice_id);
