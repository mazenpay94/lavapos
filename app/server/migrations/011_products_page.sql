-- صفحة المنتجات مثل البرنامج الحالي: سجل تغييرات المنتج (تفعيل/إلغاء تفعيل، أرشفة، إطفاء تلقائي، الأسعار، التعبئة، الكود البديل)
-- صف واحد لكل حقل تغيّر فعلاً — يُقرأ بتاب «سجل» ولحساب «آخر تفعيل» (مهلة الراكد)
CREATE TABLE IF NOT EXISTS product_change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  changed_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pcl_product ON product_change_log(product_id, field, created_at);
CREATE INDEX IF NOT EXISTS idx_pcl_created ON product_change_log(created_at);

-- المؤرشف بالصيغة القديمة «الكود~الرقم» ⇐ صيغة البرنامج الحالي «#الرقم» (الكود الأصلي محفوظ بـarchived_sku)
UPDATE products SET archived_sku = COALESCE(archived_sku, substr(sku, 1, instr(sku, '~') - 1))
  WHERE is_archived = 1 AND instr(sku, '~') > 0;
UPDATE products SET sku = '#' || id WHERE is_archived = 1 AND instr(sku, '~') > 0;
