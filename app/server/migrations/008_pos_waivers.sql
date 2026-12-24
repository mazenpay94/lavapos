-- نقطة البيع: اعتماد السماحات (الأدمن) ومن عدّل الدفعة/السماح — مثل سجل السماحات بالبرنامج الحالي
ALTER TABLE customer_payments ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customer_payments ADD COLUMN approved_by INTEGER;
ALTER TABLE customer_payments ADD COLUMN approved_at TEXT;
ALTER TABLE customer_payments ADD COLUMN updated_by INTEGER;
ALTER TABLE customer_payments ADD COLUMN updated_at TEXT;
CREATE INDEX IF NOT EXISTS idx_cpay_waiver ON customer_payments(is_waiver, id);
-- «تم التجهيز» لفاتورة نقطة البيع يستعمل is_supplied الموجود على الطلب (غير مستعمل لطلبات نقطة البيع قبلها)
CREATE INDEX IF NOT EXISTS idx_orders_offline_cust ON orders(customer_id, channel, status);
