// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// ملفات الوصولات لشركات التوصيل (بلا ربط مباشر): إكسل البرق بقالبهم، وبرايم بقالبه
const fs = require('fs');
const path = require('path');
const XLSX = require('./xlsx');
const { getSetting, normPhone, arNorm } = require('./util');

const CARRIERS = { ALBARQ: 'البرق', PRIME: 'برايم', NONE: 'بلا شركة' };

const PROVINCES = ['بغداد', 'البصرة', 'نينوى', 'أربيل', 'السليمانية', 'دهوك', 'كركوك', 'الأنبار', 'ديالى', 'صلاح الدين', 'بابل', 'شركات بابل',
  'كربلاء', 'النجف', 'القادسية', 'واسط', 'ميسان', 'ذي قار', 'المثنى'];

function templatePath(ctx, carrier) {
  const custom = path.join(ctx.DATA_DIR, 'templates', `${carrier.toLowerCase()}.xlsx`);
  if (fs.existsSync(custom)) return custom;
  const builtIn = path.join(__dirname, '..', 'data', `${carrier.toLowerCase()}_template.xlsx`);
  return fs.existsSync(builtIn) ? builtIn : null;
}

// أسماء المحافظات كما بقائمة البرق من أي كتابة (الكوت واسط، العمارة ميسان، الناصرية ذي قار…)
const PROVINCE_KEYS = [
  ['بغداد', ['بغداد']], ['البصرة', ['بصره', 'بصرة']], ['نينوى', ['نينوى', 'نينوي', 'موصل']], ['أربيل', ['اربيل', 'أربيل', 'هولير']],
  ['السليمانية', ['سليماني']], ['دهوك', ['دهوك']], ['كركوك', ['كركوك']], ['الأنبار', ['انبار', 'الأنبار', 'رمادي', 'فلوج']],
  ['ديالى', ['ديالى', 'ديالي', 'بعقوب']], ['صلاح الدين', ['صلاح', 'تكريت', 'سامراء']], ['شركات بابل', ['شركات بابل']], ['بابل', ['بابل', 'حله', 'حلة']],
  ['كربلاء', ['كربلا']], ['النجف', ['نجف']], ['القادسية', ['قادسي', 'ديواني']], ['واسط', ['واسط', 'كوت']],
  ['ميسان', ['ميسان', 'عماره', 'عمارة']], ['ذي قار', ['ذي قار', 'ذيقار', 'ناصري']], ['المثنى', ['مثنى', 'مثني', 'سماو']],
];
function provinceFor(text) {
  const t = arNorm(text);
  if (!t) return null;
  for (const [name, keys] of PROVINCE_KEYS) if (keys.some((k) => t.includes(arNorm(k)))) return name;
  return null;
}

function areasFor(db, carrier, province) {
  return db.all('SELECT area FROM carrier_areas WHERE carrier = ? AND province = ? ORDER BY area', carrier, province).map((r) => r.area);
}

// مطابقة منطقة مكتوبة يدوياً مع قائمة الشركة
function matchArea(db, carrier, province, text) {
  const list = areasFor(db, carrier, province);
  if (!list.length) return { ok: true, area: text, list };
  const t = arNorm(text);
  const exact = list.find((a) => arNorm(a) === t);
  if (exact) return { ok: true, area: exact, list };
  // بلا «ال» التعريف وبلا مسافات زائدة (الجبيلة = جبيلة)
  const bare = (x) => arNorm(x).split(/\s+/).map((w) => (w.length > 3 ? w.replace(/^ال/, '') : w)).join(' ');
  const tb = bare(text);
  const loose = list.find((a) => bare(a) === tb);
  if (loose) return { ok: true, area: loose, list };
  return { ok: false, area: text, suggestions: guessAreas(list, text), list };
}

// تخمين المنطقة من عنوان حر: اسم منطقة موجود داخل النص (الأطول أولاً)، ثم الكلمات
function guessAreas(list, text) {
  const bare = (x) => arNorm(x).split(/\s+/).map((w) => (w.length > 3 ? w.replace(/^ال/, '') : w)).filter(Boolean).join(' ');
  const t = ` ${bare(text).replace(/[^\u0600-\u06FF0-9 ]/g, ' ').replace(/\s+/g, ' ')} `;
  const scored = [];
  for (const a of list) {
    const b = bare(a);
    if (b.length >= 3 && t.includes(` ${b} `)) scored.push([a, 100 + b.length]);
  }
  if (!scored.length) {
    // كلمات عامة لا تميّز منطقة (طريق، شارع/ش، حي، قرب…)
    const STOP = new Set(['طريق', 'شارع', 'ش', 'حي', 'قرب', 'مقابل', 'منطقه', 'ناحيه', 'قضاء', 'قضا', 'مجمع', 'سوق', 'جامع', 'مدينه', 'محله', 'فلكه', 'ساحه', 'بيت', 'خلف', 'جنب', 'صوب', 'يم', 'مركز']);
    const words = t.trim().split(' ').filter((w) => w.length >= 3 && !STOP.has(w));
    for (const a of list) {
      const aw = bare(a).split(' ').filter((w) => !STOP.has(w));
      const hit = words.filter((w) => aw.includes(w)).length;
      if (hit) scored.push([a, hit * 10 - aw.length]);
    }
  }
  return scored.sort((x, y) => y[1] - x[1]).map((x) => x[0]).filter((v, i, arr) => arr.indexOf(v) === i).slice(0, 5);
}



function checkOrdersForCarrier(db, carrier, orders) {
  const problems = [];
  if (carrier !== 'ALBARQ') return problems;
  const hasAreas = db.val("SELECT COUNT(*) FROM carrier_areas WHERE carrier = 'ALBARQ'") > 0;
  for (const o of orders) {
    const provs = db.val('SELECT COUNT(*) FROM carrier_areas WHERE carrier = ? AND province = ?', carrier, o.province);
    if (hasAreas && !provs) { problems.push({ code: o.order_code, problem: `محافظة غير موجودة بقائمة البرق: ${o.province || 'فارغة'}` }); continue; }
    if (hasAreas) {
      const m = matchArea(db, carrier, o.province, o.city || '');
      if (!m.ok) problems.push({ code: o.order_code, problem: `منطقة غير موجودة بقائمة البرق: ${o.city || 'فارغة'}`, suggestions: m.suggestions });
    }
  }
  return problems;
}

function noteFor(db, o) {
  const base = o.product_info || `${o.product_name}${o.is_piece_sale ? ` (${o.total_pieces} قطعة)` : ''}`;
  const extra = getSetting(db, 'receipt_note', '');
  return [base, extra].filter(Boolean).join(' — ');
}

function buildAlbarq(ctx, orders) {
  const tp = templatePath(ctx, 'ALBARQ');
  let wb;
  let ws;
  if (tp) {
    wb = XLSX.read(fs.readFileSync(tp));
    ws = wb.Sheets[wb.SheetNames[0]];
    // مسح أي بيانات تحت العناوين
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1:G1');
    for (let r = 1; r <= range.e.r; r += 1) for (let c = 0; c <= 6; c += 1) delete ws[XLSX.utils.encode_cell({ r, c })];
  } else {
    wb = XLSX.utils.book_new();
    ws = XLSX.utils.aoa_to_sheet([['رقم الهاتف', 'المحافظة', 'المنطقة', 'العنوان', 'المبلغ الكلي', 'الملاحظات', 'رقم الطلب']]);
    XLSX.utils.book_append_sheet(wb, ws, 'Template');
  }
  const rows = orders.map((o) => {
    const m = matchArea(ctx.db, 'ALBARQ', o.province, o.city || '');
    return [normPhone(o.phone), o.province || '', m.ok ? m.area : (o.city || ''), o.address || o.city || '', o.total_iqd, noteFor(ctx.db, o), String(o.order_code)];
  });
  XLSX.utils.sheet_add_aoa(ws, rows, { origin: 'A2' });
  // الهاتف ورقم الطلب نصوص (حتى لا يضيع الصفر)
  rows.forEach((_, i) => {
    const a = ws[`A${i + 2}`]; if (a) { a.t = 's'; a.v = String(a.v); }
    const g = ws[`G${i + 2}`]; if (g) { g.t = 's'; g.v = String(g.v); }
  });
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(rows.length, 1), c: 6 } });
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// برايم: بانتظار قالبهم الرسمي — مؤقتاً نفس حقول شحنات برايم
function buildPrime(ctx, orders) {
  const tp = templatePath(ctx, 'PRIME');
  const header = ['اسم المستلم', 'هاتف المستلم', 'هاتف ثاني', 'المحافظة', 'المنطقة', 'تفاصيل العنوان', 'المبلغ', 'عدد القطع', 'معلومات المنتج', 'رقم الوصل', 'ملاحظات'];
  const data = orders.map((o) => [o.cust_name || 'زبون', normPhone(o.phone), normPhone(o.phone2), o.province || '', o.city || '', o.address || o.city || '',
    o.total_iqd, 1, o.product_info || o.product_name, String(o.order_code), getSetting(ctx.db, 'receipt_note', '')]);
  let wb;
  if (tp) {
    wb = XLSX.read(fs.readFileSync(tp));
    const ws = wb.Sheets[wb.SheetNames[0]];
    XLSX.utils.sheet_add_aoa(ws, data, { origin: 'A2' });
  } else {
    wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...data]), 'Shipments');
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function buildCarrierFile(ctx, carrier, orders) {
  const buf = carrier === 'PRIME' ? buildPrime(ctx, orders) : buildAlbarq(ctx, orders);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return { buf, name: `${CARRIERS[carrier] || carrier}-${orders.length}-${stamp}.xlsx` };
}

// قراءة قالب جديد يرفعه المستخدم (قوائم المحافظات والمناطق)
function importTemplate(ctx, carrier, buf) {
  const wb = XLSX.read(buf);
  const names = (wb.Workbook && wb.Workbook.Names) || [];
  const lists = wb.Sheets.Lists;
  let count = 0;
  if (lists && names.length) {
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM carrier_areas WHERE carrier = ?', carrier);
      for (const n of names) {
        if (n.Name === 'Governorates') continue;
        const m = /Lists!\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)/.exec(n.Ref || '');
        if (!m) continue;
        const prov = n.Name.replace(/_/g, ' ');
        for (let r = Number(m[2]); r <= Number(m[4]); r += 1) {
          const c = lists[`${m[1]}${r}`];
          const v = c ? String(c.v).replace(/\s+/g, ' ').trim() : '';
          if (v) { ctx.db.run('INSERT OR IGNORE INTO carrier_areas (carrier, province, area) VALUES (?, ?, ?)', carrier, prov, v); count += 1; }
        }
      }
    });
  }
  const dir = path.join(ctx.DATA_DIR, 'templates');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${carrier.toLowerCase()}.xlsx`), buf);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const header = XLSX.utils.sheet_to_json(ws, { header: 1 })[0] || [];
  return { areas: count, header };
}

module.exports = {
  CARRIERS, PROVINCES, areasFor, matchArea, provinceFor, guessAreas, checkOrdersForCarrier, buildCarrierFile, importTemplate,
};
