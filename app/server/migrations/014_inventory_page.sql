-- صفحة المخزون مثل البرنامج الحالي:
--   استلام البضائع: «توصيل مجاني» و«ترحيل إجباري» للفاتورة، ومصروف النقل المسجّل قبل الاستلام (يُوزَّع على الكلفة عند اكتمال الاستلام)
--   التسويات الموافق عليها: التراجع عن تسوية (مرة واحدة) بتسوية معاكسة
ALTER TABLE purchase_invoices ADD COLUMN transport_free INTEGER NOT NULL DEFAULT 0;
ALTER TABLE purchase_invoices ADD COLUMN pending_archived INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS purchase_transport (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES purchase_invoices(id),
  cash_tx_id INTEGER,
  amount_iqd INTEGER NOT NULL,
  cartons INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  applied INTEGER NOT NULL DEFAULT 0,      -- 1 = وُزِّع على كلفة بضاعة الفاتورة (landed_allocations)
  allocation_id INTEGER,
  user_id INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_ptransport_inv ON purchase_transport(invoice_id);

ALTER TABLE stock_movements ADD COLUMN undone_at TEXT;
ALTER TABLE stock_movements ADD COLUMN undone_by INTEGER;
ALTER TABLE stock_movements ADD COLUMN undo_of INTEGER;
CREATE INDEX IF NOT EXISTS idx_moves_type_at ON stock_movements(type, at);
