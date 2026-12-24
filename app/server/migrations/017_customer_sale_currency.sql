-- آخر عملة بيع اختيرت للزبون: فاتورته الجديدة تفتح بها (فارغ = عملة آخر فاتورة له، وإلا الدينار)
ALTER TABLE customers ADD COLUMN sale_currency TEXT;
