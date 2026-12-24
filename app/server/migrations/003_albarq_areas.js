'use strict';
// مناطق البرق من قالبهم (19 محافظة)
const fs = require('fs');
const path = require('path');

module.exports = (db) => {
  const f = path.join(__dirname, '..', 'data', 'albarq_areas.json');
  if (!fs.existsSync(f)) return;
  const { areas } = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const [prov, list] of Object.entries(areas)) {
    for (const a of list) db.run('INSERT OR IGNORE INTO carrier_areas (carrier, province, area) VALUES (?, ?, ?)', 'ALBARQ', prov, a);
  }
};
