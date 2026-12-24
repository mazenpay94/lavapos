-- البيع والذمة بالدينار والدولار: كل فاتورة بعملة واحدة، ولكل زبون ذمتان لا تتحول إحداهما للأخرى تلقائياً.
-- أعمدة *_iqd تبقى دائماً بالدينار (معادل الفاتورة الدولارية بسعر صرفها) حتى تبقى الأرباح والتقارير صحيحة.
ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'IQD';
ALTER TABLE orders ADD COLUMN rate REAL;
ALTER TABLE orders ADD COLUMN unit_price_cur REAL;
ALTER TABLE orders ADD COLUMN subtotal_cur REAL;
ALTER TABLE orders ADD COLUMN discount_cur REAL;
ALTER TABLE orders ADD COLUMN total_cur REAL;
-- أي ذمة تخفّضها الدفعة، وكم خفّضت منها بعملتها (للدينار يكفي amount_iqd)
ALTER TABLE customer_payments ADD COLUMN debt_currency TEXT NOT NULL DEFAULT 'IQD';
ALTER TABLE customer_payments ADD COLUMN debt_amount REAL;
-- سعر الدولار للمادة (فارغ = يُحسب من سعر الدينار ÷ سعر الصرف)
ALTER TABLE products ADD COLUMN sell_price_usd REAL;
ALTER TABLE products ADD COLUMN unit_price_usd REAL;
