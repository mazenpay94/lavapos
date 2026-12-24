// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// أمثلة التزامات جاهزة: ظاهرة وغير مفعّلة، فلا تُحسب ولا تنقص شيئاً حتى يفعّلها صاحب المحل ويعدّلها كما يريد.
// من عنده التزامات مسجّلة لا يُضاف إليه شيء.
module.exports = (db) => {
  db.exec('ALTER TABLE commitments ADD COLUMN is_example INTEGER NOT NULL DEFAULT 0');
  if (db.val('SELECT COUNT(*) FROM commitments') > 0) return;
  const add = (name, cat, freq, day, amount) => db.run(`INSERT INTO commitments (name, frequency, amount_iqd, amount_known, currency, expense_category, due_day, start_date, active, is_example)
    VALUES (?, ?, ?, ?, 'IQD', ?, ?, date('now','localtime'), 0, 1)`, name, freq, amount, amount ? 1 : 0, cat, day);
  add('عامل 1', 'WORKERS', 'WEEKLY', 4, 60000);
  add('عامل 2', 'WORKERS', 'WEEKLY', 4, 60000);
  add('إيجار المحل', 'RENT', 'MONTHLY', 1, 200000);
  add('المولدة', 'OTHER', 'MONTHLY', 1, 0);
};
