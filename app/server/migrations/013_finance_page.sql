-- المالية مثل البرنامج الحالي:
--   الصناديق: النوع (نقدي/بنك/بطاقة/آخر) والصندوق الخاص (رصيده وحركاته للأدمن فقط)
--   الحركات: تعديل (من/متى) + سجل التعديلات والحذف
--   الالتزامات: العملة، «المبلغ معلوم»، تصنيف المصروف (والتكرار السنوي يُخزَّن YEARLY بنفس عمود frequency)
ALTER TABLE cash_boxes ADD COLUMN account_type TEXT NOT NULL DEFAULT 'CASH';
ALTER TABLE cash_boxes ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;

ALTER TABLE cash_tx ADD COLUMN updated_at TEXT;
ALTER TABLE cash_tx ADD COLUMN updated_by INTEGER;

CREATE TABLE IF NOT EXISTS cash_tx_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id INTEGER NOT NULL,
  action TEXT NOT NULL,                 -- UPDATE | DELETE
  type TEXT,
  box_id INTEGER,
  currency TEXT,
  old_amount REAL,
  new_amount REAL,
  old_note TEXT,
  new_note TEXT,
  changed_by INTEGER,
  changed_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cash_tx_audit_tx ON cash_tx_audit(tx_id);
CREATE INDEX IF NOT EXISTS idx_cash_tx_box_at ON cash_tx(box_id, at);

ALTER TABLE commitments ADD COLUMN currency TEXT NOT NULL DEFAULT 'IQD';
ALTER TABLE commitments ADD COLUMN amount_known INTEGER NOT NULL DEFAULT 1;
ALTER TABLE commitments ADD COLUMN expense_category TEXT NOT NULL DEFAULT 'OTHER';
