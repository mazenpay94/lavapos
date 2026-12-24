-- صفحة المشتريات مثل البرنامج الحالي: طباعة قائمة الاستلام، الحذف الناعم، السعر قبل الخصم،
-- استثناء المورد من النقل، تفاصيل الدفعة (عملة الدين ومبلغها والفاتورة)، اعتماد السماح، وأجور حوالة الصندوق
ALTER TABLE purchase_invoices ADD COLUMN printed_at TEXT;
ALTER TABLE purchase_invoices ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE purchase_invoices ADD COLUMN updated_at TEXT;
ALTER TABLE purchase_invoices ADD COLUMN updated_by INTEGER;

-- سعر القطعة قبل الخصم (بعملتها) — التعديل يرجع لنفس السعر بلا انحراف تقريب
ALTER TABLE purchase_invoice_items ADD COLUMN gross_unit_cost REAL;
UPDATE purchase_invoice_items SET gross_unit_cost = CASE WHEN discount_pct > 0 AND discount_pct < 100
  THEN unit_cost / (1 - discount_pct / 100.0) ELSE unit_cost END;

ALTER TABLE suppliers ADD COLUMN transport_exempt INTEGER NOT NULL DEFAULT 0;

-- الدفعة: عملة الدين ومبلغها (قد تختلف عن عملة الصندوق)، والفاتورة المقصودة، واعتماد السماح ومن عدّلها
ALTER TABLE supplier_payments ADD COLUMN debt_currency TEXT;
ALTER TABLE supplier_payments ADD COLUMN debt_amount REAL;
ALTER TABLE supplier_payments ADD COLUMN invoice_id INTEGER;
ALTER TABLE supplier_payments ADD COLUMN fee_tx_id INTEGER;
ALTER TABLE supplier_payments ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE supplier_payments ADD COLUMN approved_by INTEGER;
ALTER TABLE supplier_payments ADD COLUMN updated_by INTEGER;
ALTER TABLE supplier_payments ADD COLUMN updated_at TEXT;
-- عملة الدين للدفعات القديمة = عملة ما طُبّقت عليه (وإلا عملة الصندوق)، ومبلغها محوّل بسعر الدفعة
UPDATE supplier_payments SET debt_currency = CASE
    WHEN (SELECT COALESCE(SUM(applied_usd),0) FROM supplier_payment_invoices WHERE payment_id = supplier_payments.id) > 0 THEN 'USD'
    WHEN (SELECT COALESCE(SUM(applied_iqd),0) FROM supplier_payment_invoices WHERE payment_id = supplier_payments.id) > 0 THEN 'IQD'
    ELSE currency END
  WHERE debt_currency IS NULL;
UPDATE supplier_payments SET debt_amount = CASE
    WHEN debt_currency = currency THEN amount
    WHEN currency = 'IQD' THEN ROUND(amount / COALESCE(NULLIF(rate, 0), 1500), 2)
    ELSE ROUND(amount * COALESCE(NULLIF(rate, 0), 1500))
  END
  WHERE debt_amount IS NULL;
-- الفاتورة المقصودة للدفعات القديمة = أول فاتورة طُبّقت عليها
UPDATE supplier_payments SET invoice_id = (SELECT MIN(invoice_id) FROM supplier_payment_invoices WHERE payment_id = supplier_payments.id) WHERE invoice_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_spi_invoice ON supplier_payment_invoices(invoice_id);
CREATE INDEX IF NOT EXISTS idx_sp_supplier ON supplier_payments(supplier_id, id);

-- أجور حوالة الصندوق لكل مليون دينار (يحددها الأدمن من نافذة الدفع)
ALTER TABLE cash_boxes ADD COLUMN transfer_fee_per_million_iqd INTEGER NOT NULL DEFAULT 0;

-- المخزن المستهدف للفاتورة (وجهة الاستلام) — منفصل عن warehouse_id (مخزن الإدخال المباشر) مثل البرنامج الحالي:
-- المستلمة مباشرةً تبقى على مخزنها، والباقي على المخزن الرئيسي («القديم كله رئيسي»)
ALTER TABLE purchase_invoices ADD COLUMN target_warehouse_id INTEGER;
UPDATE purchase_invoices SET target_warehouse_id = COALESCE(warehouse_id,
    (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'default_warehouse_id' AND CAST(value AS INTEGER) > 0),
    (SELECT id FROM warehouses WHERE is_default = 1 AND active = 1 ORDER BY id LIMIT 1),
    (SELECT id FROM warehouses WHERE active = 1 ORDER BY id LIMIT 1))
  WHERE target_warehouse_id IS NULL;
