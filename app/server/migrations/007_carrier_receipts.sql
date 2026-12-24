-- رقم وصل شركة التوصيل (يُربط من ملف طلبات الشركة بعد الرفع)
ALTER TABLE orders ADD COLUMN receipt_number TEXT;
CREATE INDEX idx_orders_receipt ON orders(receipt_number) WHERE receipt_number IS NOT NULL;
