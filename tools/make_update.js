'use strict';
// صنع ملف تحديث موقّع: node tools/make_update.js "ملاحظات النسخة"
// الناتج: dist/lava-pos-<version>.lavaupd + dist/latest.json (يُنشران بموقع التحديثات فتسحبهما البرامج وحدها، أو يُرفع الملف من الإعدادات)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const APP = process.env.LAVA_APP_DIR || path.join(ROOT, 'app'); // نسخة خاصة: مجلد مؤقت من make_custom.sh
const DIST = process.env.LAVA_DIST_DIR || path.join(ROOT, 'dist');
const version = JSON.parse(fs.readFileSync(path.join(APP, 'version.json'), 'utf8')).version;
const notes = process.argv[2] || '';

function walk(dir, base = '') {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (fs.statSync(full).isDirectory()) out.push(...walk(full, rel));
    else out.push(rel);
  }
  return out;
}

const files = {};
for (const rel of walk(APP)) files[rel] = fs.readFileSync(path.join(APP, rel)).toString('base64');
const list = Object.keys(files).sort().map((f) => `${f}:${crypto.createHash('sha256').update(Buffer.from(files[f], 'base64')).digest('hex')}`);
const signed = Buffer.from(`lava-pos\n${version}\n${JSON.stringify(notes)}\n${list.join('\n')}`);
const key = fs.readFileSync(path.join(__dirname, '..', '..', 'keys', 'update_private.pem'), 'utf8');
const signature = crypto.sign(null, signed, key).toString('base64');
const pkg = {
  app: 'lava-pos', version, notes, built: new Date().toISOString(), files, signature,
};
const out = path.join(DIST, `lava-pos-${version}.lavaupd`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, zlib.gzipSync(Buffer.from(JSON.stringify(pkg)), { level: 9 }));
fs.writeFileSync(path.join(DIST, 'latest.json'), JSON.stringify({ version, file: path.basename(out), notes }, null, 1));
console.log(`${out} (${Object.keys(files).length} files, ${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
