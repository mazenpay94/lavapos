// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// مورد «أساسي» وفاتورته جاهزان في كل برنامج: تُضاف إليها البضاعة الموجودة في المحل أصلاً، بلا دين على أحد.
// من سبق أن أنشأ «أساسي» بفواتير بنفسه لا يُلمس شيء عنده.
module.exports = (db) => {
  const own = db.all("SELECT id FROM suppliers WHERE TRIM(name) IN ('أساسي', 'اساسي') ORDER BY id");
  if (own.some((s) => db.val('SELECT COUNT(*) FROM purchase_invoices WHERE supplier_id = ?', s.id) > 0
    || db.val('SELECT COUNT(*) FROM supplier_payments WHERE supplier_id = ?', s.id) > 0)) return;
  let sid = own.length ? own[0].id : 0;
  if (sid) db.run('UPDATE suppliers SET active = 1, transport_exempt = 1, auto_discount_pct = 0 WHERE id = ?', sid);
  else {
    let code = '000';
    for (let i = 1; db.get('SELECT id FROM suppliers WHERE code = ?', code); i += 1) code = `000-${i}`;
    sid = db.run("INSERT INTO suppliers (name, code, transport_exempt) VALUES ('أساسي', ?, 1)", code).id;
  }
  const wid = db.val("SELECT id FROM warehouses WHERE active = 1 AND id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'default_warehouse_id')")
    || db.val('SELECT id FROM warehouses WHERE active = 1 ORDER BY is_default DESC, id LIMIT 1');
  const no = (db.val('SELECT COALESCE(MAX(invoice_number),0) FROM purchase_invoices') || 0) + 1;
  const rate = Number(db.val("SELECT value FROM settings WHERE key = 'usd_rate'")) || 1500;
  const inv = db.run(`INSERT INTO purchase_invoices (invoice_number, supplier_id, usd_rate, notes, warehouse_id, target_warehouse_id, status, receipt_status, payment_status, transport_free, confirmed_at)
    VALUES (?, ?, ?, 'الفاتورة الأساسية', ?, ?, 'CONFIRMED', 'RECEIVED', 'PAID', 1, datetime('now','localtime'))`, no, sid, rate, wid, wid).id;
  const set = (k, v) => db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v));
  set('base_supplier_id', sid);
  set('base_invoice_id', inv);
};
