-- صفحة الطلبات مثل البرنامج الحالي: الاستبدال على الطلب، وطابور الفواتير (طلبات فاتورة مشتريات من ملخص البضائع)
ALTER TABLE orders ADD COLUMN replacement_product_name TEXT;
ALTER TABLE orders ADD COLUMN replacement_product_id INTEGER;

CREATE TABLE IF NOT EXISTS order_queues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  order_ids TEXT NOT NULL,                 -- JSON [id,…]
  purchase_invoice_id INTEGER,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
