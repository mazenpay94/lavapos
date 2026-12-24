// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// استيراد البيانات القديمة من ملف إكسل A-Z (xlsb / xlsm / xlsx):
//   المواد ⇐ ورقة MK، المخزن ⇐ ورقة RSD، الزبائن ⇐ ورقة Qm
// المعاينة أولاً (لا يدخل شيء)، ثم الاستيراد بمعاملة واحدة. إعادة رفع نفس الملف لا تكرر شيئاً.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { normPhone, arNorm, audit } = require('./util');
const stock = require('./stock');
const O = require('./orders');
const { provinceFor } = require('./carriers');

let XLSX = null;
function xlsx() {
  // eslint-disable-next-line global-require
  if (!XLSX) XLSX = require('../vendor/xlsx.full.min.js');
  return XLSX;
}

const NOTE = 'مستورد من ملف A-Z';
const clean = (s) => String(s ?? '').replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim();
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n) => Math.round(n * 100) / 100;

// رمز المادة من اسمها: حرف + أرقام (U1303) أولاً، وإلا أي رمز مثل BX1 / DP30 / TKG40
const CODE_MAIN = /^[A-Z]\d{3,5}$/;
const CODE_ANY = /^[A-Z]{1,3}\d{1,6}$/;
function codeOf(name) {
  const toks = clean(name).toUpperCase().split(/[\s()]+/).filter(Boolean);
  const main = toks.filter((t) => CODE_MAIN.test(t));
  if (main.length) return main[main.length - 1];
  const any = toks.filter((t) => CODE_ANY.test(t));
  return any.length ? any[any.length - 1] : null;
}

// «FA ||» ⇐ FA ؛ MK وOUT ليسا موردين
function supplierCode(v) {
  const m = clean(v).toUpperCase().match(/^([A-Z]{1,4})\s*\|\|/);
  if (!m || ['MK', 'OUT'].includes(m[1])) return null;
  return m[1];
}

function sheet(wb, name) {
  const key = Object.keys(wb.Sheets).find((k) => k.trim().toLowerCase() === name.toLowerCase());
  return key ? xlsx().utils.sheet_to_json(wb.Sheets[key], { header: 1, defval: '', raw: true }) : null;
}

function parse(buf) {
  let wb;
  try {
    wb = xlsx().read(buf, {
      type: 'buffer', sheets: ['MK', 'RSD', 'Qm'], bookVBA: false, cellFormula: false, cellHTML: false, cellText: false, cellStyles: false,
    });
  } catch (_) {
    throw new Error('تعذّرت قراءة الملف — تأكد أنه ملف إكسل A-Z');
  }
  const mk = sheet(wb, 'MK');
  const rsd = sheet(wb, 'RSD');
  const qm = sheet(wb, 'Qm');
  if (!mk && !rsd && !qm) throw new Error('الملف لا يحتوي أوراق A-Z (MK / RSD / Qm)');

  // المواد: A الاسم، B سعر القطعة، C التعبئة، D سعر الكارتون، E التوصيل، F كلفة القطعة، G المضاعف، O «المورد ||»، Q مفعّلة
  const products = [];
  const seen = new Set();
  let dupNames = 0;
  for (const r of (mk || []).slice(1)) {
    const name = clean(r[0]);
    if (!name || name === 'الاسم') continue;
    const key = arNorm(name);
    if (seen.has(key)) { dupNames += 1; continue; }
    seen.add(key);
    const pack = Math.max(1, Math.round(toNum(r[2])) || 1);
    const piecePrice = toNum(r[1]);
    const pieceCost = toNum(r[5]) * (toNum(r[6]) || 1);
    products.push({
      name,
      code: codeOf(name),
      supplier: supplierCode(r[14]),
      pack,
      unit_price: Math.round(piecePrice),
      sell: Math.round(toNum(r[3])) || Math.round(piecePrice * pack),
      unit_cost: r2(pieceCost),
      cost: Math.round(pieceCost * pack),
      delivery: Math.round(toNum(r[4])),
      active: String(r[16]).toLowerCase() !== 'false',
    });
  }
  // أجرة التوصيل الأكثر تكراراً = الافتراضية؛ المختلفة تصير «توصيل خاص للمنتج»
  const freq = {};
  products.forEach((p) => { freq[p.delivery] = (freq[p.delivery] || 0) + 1; });
  const commonDelivery = Number(Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || 0);

  // المخزن: A الاسم، B الكمية بالكراتين، C كلفة الكارتون
  const stockRows = [];
  for (const r of (rsd || []).slice(1)) {
    const name = clean(r[0]);
    if (!name || name === 'الاسم') continue;
    stockRows.push({
      name, code: codeOf(name), qty: Math.round(toNum(r[1])), carton_cost: Math.round(toNum(r[2])),
    });
  }

  // الزبائن: D عنوان/رقم، E الهاتف، F هاتف ثانٍ، G المحافظة، H المنطقة، I عدد الطلبات
  const customers = [];
  const phones = new Map();
  let badPhones = 0;
  for (const r of (qm || []).slice(1)) {
    const phone = normPhone(typeof r[4] === 'number' ? Math.round(r[4]).toString() : r[4]);
    if (phone.length !== 11 || !phone.startsWith('07')) { if (clean(r[4]) && clean(r[4]) !== 'Phone') badPhones += 1; continue; }
    const p2 = normPhone(typeof r[5] === 'number' ? Math.round(r[5]).toString() : r[5]);
    const provRaw = clean(r[6]);
    const d = clean(r[3]);
    const c = {
      phone,
      phone2: p2.length === 11 && p2.startsWith('07') && p2 !== phone ? p2 : null,
      province: provinceFor(provRaw),
      prov_raw: provRaw,
      city: clean(r[7]),
      address: /[؀-ۿ]/.test(d) ? d.slice(0, 200) : '',
      count: Math.max(0, Math.round(toNum(r[8]))),
    };
    const prev = phones.get(phone);
    if (prev) { if (c.count > prev.count) Object.assign(prev, c); continue; }
    phones.set(phone, c);
    customers.push(c);
  }
  return {
    products, stock: stockRows, customers, common_delivery: commonDelivery, dup_names: dupNames, bad_phones: badPhones,
    sheets: { MK: !!mk, RSD: !!rsd, Qm: !!qm },
  };
}

// خطة الاستيراد مقابل ما في البرنامج الآن (بلا أي كتابة)
function plan(db, data) {
  const bySku = new Map(db.all('SELECT id, sku, name, pack_size, notes FROM products').map((p) => [String(p.sku).toUpperCase(), p]));
  const byName = new Map();
  for (const p of bySku.values()) byName.set(arNorm(p.name), p);
  const supCodes = new Set(db.all('SELECT code FROM suppliers').map((s) => String(s.code).toUpperCase()));

  const codeCount = {};
  data.products.forEach((p) => { if (p.code) codeCount[p.code] = (codeCount[p.code] || 0) + 1; });
  const fileNames = new Set(data.products.map((p) => arNorm(p.name)));
  const prods = data.products.map((p) => {
    // بالاسم أولاً، ثم بالرمز
    const exName = byName.get(arNorm(p.name));
    if (exName) return { ...p, action: 'update', existing_id: exName.id, existing_name: exName.name };
    const ex = p.code ? bySku.get(p.code) : null;
    if (!ex) return { ...p, action: 'new' };
    // نفس الرمز باسم آخر: مستوردة سابقاً وتغيّر اسمها ⇐ تحديث؛ رمز مكرر داخل الملف ⇐ مادة جديدة برمز AZ؛ غير ذلك ⇐ تعارض
    if (String(ex.notes || '').includes(NOTE) && codeCount[p.code] === 1 && !fileNames.has(arNorm(ex.name))) {
      return { ...p, action: 'update', existing_id: ex.id, existing_name: ex.name };
    }
    if (codeCount[p.code] > 1) return { ...p, action: 'new' };
    return { ...p, action: 'conflict', existing_id: ex.id, existing_name: ex.name };
  });
  const newSuppliers = [...new Set(prods.filter((p) => p.action !== 'conflict' && p.supplier && !supCodes.has(p.supplier)).map((p) => p.supplier))];

  // مطابقة أسطر المخزن: بالرمز ثم بالاسم، من مواد الملف أو مواد البرنامج
  const fileByCode = new Map(prods.filter((p) => p.code && codeCount[p.code] === 1).map((p) => [p.code, p]));
  const fileByName = new Map(prods.map((p) => [arNorm(p.name), p]));
  const moved = new Set(db.all('SELECT DISTINCT product_id FROM stock_movements').map((m) => m.product_id));
  const targeted = new Set();
  const stockPlan = data.stock.map((s) => {
    const fp = fileByName.get(arNorm(s.name)) || (s.code && fileByCode.get(s.code));
    let target = null;
    if (fp && fp.action !== 'conflict') target = { file: fp, existing_id: fp.existing_id || null };
    else if (!fp) {
      const ex = byName.get(arNorm(s.name));
      if (ex) target = { file: null, existing_id: ex.id };
    }
    if (s.qty <= 0) return { ...s, action: 'skip_nonpositive' };
    if (!target) return { ...s, action: 'skip_unmatched' };
    if (target.existing_id && moved.has(target.existing_id)) return { ...s, action: 'skip_has_moves' };
    const key = target.file ? `f:${arNorm(target.file.name)}` : `e:${target.existing_id}`;
    if (targeted.has(key)) return { ...s, action: 'skip_duplicate' };
    targeted.add(key);
    return { ...s, action: 'import', product_name: target.file ? target.file.name : null, existing_id: target.existing_id };
  });

  const custByPhone = new Map();
  for (const c of db.all('SELECT id, phone, phone2, province, city, address FROM customers')) {
    custByPhone.set(c.phone, c);
    if (c.phone2) custByPhone.set(c.phone2, c);
  }
  const custs = data.customers.map((c) => {
    const ex = custByPhone.get(c.phone) || (c.phone2 && custByPhone.get(c.phone2));
    if (!ex) return { ...c, action: 'new' };
    const fill = (!ex.province && c.province) || (!ex.city && c.city) || (!ex.address && c.address) || (!ex.phone2 && c.phone2 && !custByPhone.has(c.phone2));
    return { ...c, action: fill ? 'fill' : 'exists', existing_id: ex.id };
  });

  const count = (arr, a) => arr.filter((x) => x.action === a).length;
  return {
    products: prods,
    stock: stockPlan,
    customers: custs,
    new_suppliers: newSuppliers,
    summary: {
      sheets: data.sheets,
      products: {
        total: prods.length, new: count(prods, 'new'), update: count(prods, 'update'), conflict: count(prods, 'conflict'), dup_names: data.dup_names, new_suppliers: newSuppliers.length,
      },
      stock: {
        total: stockPlan.length,
        import: count(stockPlan, 'import'),
        cartons: stockPlan.filter((s) => s.action === 'import').reduce((a, s) => a + s.qty, 0),
        value: stockPlan.filter((s) => s.action === 'import').reduce((a, s) => a + s.qty * s.carton_cost, 0),
        nonpositive: count(stockPlan, 'skip_nonpositive'),
        unmatched: count(stockPlan, 'skip_unmatched'),
        has_moves: count(stockPlan, 'skip_has_moves'),
        duplicate: count(stockPlan, 'skip_duplicate'),
      },
      customers: {
        total: custs.length, new: count(custs, 'new'), fill: count(custs, 'fill'), exists: count(custs, 'exists'), bad_phones: data.bad_phones,
        banned: custs.filter((c) => c.prov_raw === 'منع').length,
      },
    },
    samples: {
      conflicts: prods.filter((p) => p.action === 'conflict').slice(0, 30).map((p) => ({ code: p.code, name: p.name, existing_name: p.existing_name })),
      unmatched: stockPlan.filter((s) => s.action === 'skip_unmatched').slice(0, 30).map((s) => ({ name: s.name, qty: s.qty })),
      new_products: prods.filter((p) => p.action === 'new').slice(0, 8).map((p) => ({
        code: p.code, name: p.name, pack: p.pack, sell: p.sell, cost: p.cost, supplier: p.supplier,
      })),
    },
  };
}

// ===== ملف المعاينة المؤقت (بمجلد البيانات) =====
function tmpDir(dataDir) {
  const d = path.join(dataDir, 'import');
  fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(d)) {
    const full = path.join(d, f);
    try { if (Date.now() - fs.statSync(full).mtimeMs > 24 * 3600 * 1000) fs.unlinkSync(full); } catch (_) { /* ignore */ }
  }
  return d;
}
function savePreview(dataDir, data, fileName) {
  const token = crypto.randomBytes(9).toString('hex');
  fs.writeFileSync(path.join(tmpDir(dataDir), `az-${token}.json`), JSON.stringify({ file: fileName, data }));
  return token;
}
function loadPreview(dataDir, token) {
  if (!/^[a-f0-9]{18}$/.test(String(token || ''))) return null;
  const f = path.join(tmpDir(dataDir), `az-${token}.json`);
  if (!fs.existsSync(f)) return null;
  return { ...JSON.parse(fs.readFileSync(f, 'utf8')), path: f };
}

function nextAzSku(db, used) {
  for (let n = 1; n < 100000; n += 1) {
    const sku = `AZ${String(n).padStart(4, '0')}`;
    if (!used.has(sku) && !db.get('SELECT id FROM products WHERE sku = ?', sku)) { used.add(sku); return sku; }
  }
  throw new Error('تعذّر توليد رمز');
}

// الاستيراد الفعلي بمعاملة واحدة
function commit(db, ctx, data, opts) {
  const p = plan(db, data);
  const res = {
    suppliers: 0, products_new: 0, products_updated: 0, stock_lines: 0, stock_cartons: 0, customers_new: 0, customers_filled: 0,
  };
  db.tx(() => {
    const supId = new Map(db.all('SELECT id, code FROM suppliers').map((s) => [String(s.code).toUpperCase(), s.id]));
    const prodId = new Map(); // رمز/اسم مادة الملف ⇐ رقمها بالبرنامج
    if (opts.products) {
      for (const code of p.new_suppliers) {
        supId.set(code, db.run('INSERT INTO suppliers (name, code, notes) VALUES (?, ?, ?)', code, code, NOTE).id);
        res.suppliers += 1;
      }
      const used = new Set();
      for (const x of p.products) {
        if (x.action === 'conflict') continue;
        const custom = x.delivery && x.delivery !== data.common_delivery ? 1 : 0;
        const vals = {
          name: x.name,
          supplier_id: x.supplier ? (supId.get(x.supplier) || null) : null,
          pack_size: x.pack,
          unit_cost: x.unit_cost,
          unit_cost_currency: 'IQD',
          cost_iqd: x.cost,
          sell_price_iqd: x.sell,
          unit_price_iqd: x.unit_price,
          has_custom_delivery: custom,
          delivery_cost_iqd: custom ? x.delivery : 0,
          is_active: x.active ? 1 : 0,
        };
        let id = x.existing_id;
        if (x.action === 'new') {
          const sku = x.code && !used.has(x.code) ? x.code : nextAzSku(db, used);
          used.add(sku);
          const cols = ['sku', ...Object.keys(vals), 'notes'];
          id = db.run(`INSERT INTO products (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, sku, ...Object.values(vals), NOTE).id;
          db.run('INSERT INTO product_price_history (product_id, user_id, new_cost, new_sell, new_unit, source) VALUES (?, ?, ?, ?, ?, ?)',
            id, ctx.user.id, x.cost, x.sell, x.unit_price, 'استيراد A-Z');
          res.products_new += 1;
        } else {
          const cur = db.get('SELECT * FROM products WHERE id = ?', id);
          if (!vals.supplier_id) vals.supplier_id = cur.supplier_id; // لا نمسح مورداً موجوداً
          db.run(`UPDATE products SET ${Object.keys(vals).map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`, ...Object.values(vals), id);
          if (cur.cost_iqd !== x.cost || cur.sell_price_iqd !== x.sell || cur.unit_price_iqd !== x.unit_price) {
            db.run(`INSERT INTO product_price_history (product_id, user_id, old_cost, new_cost, old_sell, new_sell, old_unit, new_unit, source)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ctx.user.id, cur.cost_iqd, x.cost, cur.sell_price_iqd, x.sell, cur.unit_price_iqd, x.unit_price, 'استيراد A-Z');
          }
          res.products_updated += 1;
        }
        prodId.set(`n:${arNorm(x.name)}`, id);
      }
    }
    if (opts.stock) {
      const wid = O.primaryWarehouse(db);
      const moved = new Set(db.all('SELECT DISTINCT product_id FROM stock_movements').map((m) => m.product_id));
      for (const s of p.stock) {
        if (s.action !== 'import') continue;
        const id = s.existing_id || (s.product_name && prodId.get(`n:${arNorm(s.product_name)}`));
        if (!id || moved.has(id)) continue;
        const prod = db.get('SELECT id, pack_size, cost_iqd FROM products WHERE id = ?', id);
        const cartonCost = s.carton_cost > 0 ? s.carton_cost : prod.cost_iqd;
        stock.stockIn(db, {
          product_id: id, warehouse_id: wid, unit: 'carton', qty: s.qty, piece_cost: cartonCost / Math.max(1, prod.pack_size), type: 'OPENING', ref_type: 'import', user_id: ctx.user.id, notes: NOTE,
        });
        moved.add(id);
        res.stock_lines += 1;
        res.stock_cartons += s.qty;
      }
    }
    if (opts.customers) {
      for (const c of p.customers) {
        const extra = [c.count ? `تعاملات سابقة: ${c.count}` : '', c.prov_raw === 'منع' ? '⛔ ممنوع (حسب ملف A-Z)' : '', !c.province && c.prov_raw && c.prov_raw !== 'منع' ? c.prov_raw : ''].filter(Boolean).join(' — ');
        if (c.action === 'new') {
          if (db.get('SELECT id FROM customers WHERE phone = ?', c.phone)) continue;
          const p2 = c.phone2 && !db.get('SELECT id FROM customers WHERE phone = ? OR phone2 = ?', c.phone2, c.phone2) ? c.phone2 : null;
          db.run("INSERT INTO customers (name, phone, phone2, province, city, address, notes, channel) VALUES ('', ?, ?, ?, ?, ?, ?, 'offline')",
            c.phone, p2, c.province, c.city || null, c.address || null, `${NOTE}${extra ? ` — ${extra}` : ''}`);
          res.customers_new += 1;
        } else if (c.action === 'fill') {
          const cur = db.get('SELECT * FROM customers WHERE id = ?', c.existing_id);
          const p2 = !cur.phone2 && c.phone2 && !db.get('SELECT id FROM customers WHERE phone = ? OR phone2 = ?', c.phone2, c.phone2) ? c.phone2 : cur.phone2;
          db.run('UPDATE customers SET province = ?, city = ?, address = ?, phone2 = ? WHERE id = ?',
            cur.province || c.province, cur.city || c.city || null, cur.address || c.address || null, p2, cur.id);
          res.customers_filled += 1;
        }
      }
    }
  });
  audit(db, ctx, 'import.az', 'system', null, res);
  return res;
}

// قالب الرفع: نفس أوراق ملف A-Z وأعمدته (MK للمواد، RSD للمخزن، Qm للزبائن) بعناوين واضحة؛
// الأعمدة التي لا تُقرأ تبقى بمكانها مخفية حتى يُنسخ من ملف A-Z مباشرة.
function template() {
  const X = xlsx();
  const wb = X.utils.book_new();
  const mkHead = ['الاسم (مع رمز المادة بآخره مثل U1303)', 'سعر القطعة', 'التعبئة (قطع بالكارتون)', 'سعر الكارتون', 'أجرة التوصيل', 'كلفة القطعة (دينار)', 'المضاعف (1)',
    '', '', '', '', '', '', '', 'المورد (مثل TR ||)', '', 'مفعّلة (TRUE أو FALSE)'];
  const mk = X.utils.aoa_to_sheet([mkHead]);
  mk['!cols'] = mkHead.map((h, i) => (h ? { wch: i === 0 ? 46 : 18 } : { wch: 4, hidden: true }));
  X.utils.book_append_sheet(wb, mk, 'MK');
  const rsdHead = ['الاسم (نفس اسم المادة)', 'الكمية (كارتون)', 'كلفة الكارتون (دينار)'];
  const rsd = X.utils.aoa_to_sheet([rsdHead]);
  rsd['!cols'] = [{ wch: 46 }, { wch: 16 }, { wch: 20 }];
  X.utils.book_append_sheet(wb, rsd, 'RSD');
  const qmHead = ['', '', '', 'العنوان', 'الهاتف', 'هاتف ثانٍ', 'المحافظة', 'المنطقة', 'عدد التعاملات السابقة'];
  const qm = X.utils.aoa_to_sheet([qmHead]);
  qm['!cols'] = qmHead.map((h) => (h ? { wch: 20 } : { wch: 3, hidden: true }));
  X.utils.book_append_sheet(wb, qm, 'Qm');
  wb.Workbook = { Views: [{ RTL: true }] };
  return X.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  parse, plan, commit, savePreview, loadPreview, codeOf, template, NOTE,
};
