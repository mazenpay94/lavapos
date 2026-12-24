'use strict';
// نسخة نقطة البيع: منفذ مستقل، زبون البيع النقدي السريع، بلا أجور توصيل، وأدوار تناسب المحل
module.exports = (db) => {
  const set = (k, v) => db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
  set('server_port', '8686');
  set('default_carrier', 'NONE');
  set('fee_albarq', '0');
  set('fee_prime', '0');
  set('price_markup_base', '0');
  const phone = '07000000000';
  let row = db.get('SELECT id FROM customers WHERE phone = ?', phone);
  if (!row) row = { id: db.run("INSERT INTO customers (name, phone, channel) VALUES ('زبون نقدي', ?, 'offline')", phone).id };
  set('walkin_customer_id', String(row.id));
  db.run("UPDATE customers SET channel = 'offline'");
  const role = (name, perms) => db.run('UPDATE roles SET perms = ? WHERE name = ?', JSON.stringify(perms), name);
  role('مبيعات', ['pos', 'products.view']);
  role('مخزن وتجهيز', ['products.view', 'inventory.view', 'inventory.manage']);
  role('محاسب', ['finance', 'finance.cash', 'commitments', 'reports', 'purchases', 'products.view', 'orders.costs']);
};
