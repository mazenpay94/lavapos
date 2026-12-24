-- ربط تسديد الفاتورة النقدية بفاتورتها: الفاتورة النقدية «مدفوعة» بذاتها، وباقي التسديدات تُوزَّع على الآجل الأقدم
ALTER TABLE customer_payments ADD COLUMN cart_id TEXT;
-- التسديدات التلقائية للفواتير النقدية قبل هذا التحديث: تُربط بفاتورتها من ملاحظتها «فاتورة نقدية <أول 6 من رقم السلة>»
UPDATE customer_payments SET cart_id = (
  SELECT o.cart_id FROM orders o
  WHERE o.customer_id = customer_payments.customer_id AND o.channel = 'offline'
    AND customer_payments.notes = 'فاتورة نقدية ' || substr(o.cart_id, 1, 6)
  ORDER BY o.id LIMIT 1)
WHERE cart_id IS NULL AND is_waiver = 0 AND notes LIKE 'فاتورة نقدية %';
