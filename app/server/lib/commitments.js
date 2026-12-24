// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// الالتزامات: الرصيد يُحسب دائماً من الدورات والدفعات (لا رصيد مخزّن ⇒ لا تلف)
//  - remaining: المستحق حتى اليوم ناقص المدفوع (يستعمله رأس المال)
//  - credit_balance: نفس رصيد البرنامج الحالي = المدفوع − مبلغ الدورة × عدد الدورات حتى الدورة الحالية
//    (الدورة الحالية = أول استحقاق ≥ اليوم، وتُعرض «غير مستحق بعد» إن لم يحن موعدها). سالب = متبقٍّ، موجب = سلفة بذمته
const { today } = require('./util');

function parseD(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function fmtD(dt) {
  return dt.toISOString().slice(0, 10);
}
function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

// تواريخ الاستحقاق من البداية حتى «إلى» (محدودة العدد)
function dueDates(c, until) {
  const out = [];
  const start = parseD(c.start_date);
  const end = parseD(c.end_date && c.end_date < until ? c.end_date : until);
  if (c.frequency === 'ONE_TIME') {
    if (start <= end) out.push(fmtD(start));
    return out;
  }
  if (c.frequency === 'WEEKLY') {
    const wd = Math.min(6, Math.max(0, Number(c.due_day) || 0));
    const first = new Date(start);
    first.setUTCDate(first.getUTCDate() + ((wd - first.getUTCDay() + 7) % 7));
    for (let d = first, i = 0; d <= end && i < 2000; i += 1) {
      out.push(fmtD(d));
      d = new Date(d); d.setUTCDate(d.getUTCDate() + 7);
    }
    return out;
  }
  if (c.frequency === 'YEARLY') {
    // يوم السنة (1 = 1 كانون الثاني) مثل البرنامج الحالي
    const doy = Math.min(366, Math.max(1, Number(c.due_day) || 1));
    for (let y = start.getUTCFullYear(), i = 0; i < 200; y += 1, i += 1) {
      const d = new Date(Date.UTC(y, 0, doy));
      if (d > end) break;
      if (d >= start) out.push(fmtD(d));
    }
    return out;
  }
  // شهري: يوم الاستحقاق (31 = آخر الشهر) مقصوص لطول الشهر — والشهر يتقدم دائماً فلا حلقة لا نهائية
  const day = Math.min(31, Math.max(1, Number(c.due_day) || 1));
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  for (let i = 0; i < 1200; i += 1) {
    const d = new Date(Date.UTC(y, m, Math.min(day, daysInMonth(y, m))));
    if (d > end) break;
    if (d >= start) out.push(fmtD(d));
    m += 1;
    if (m > 11) { m = 0; y += 1; }
  }
  return out;
}

function nextDue(c) {
  const t = today();
  const far = `${Number(t.slice(0, 4)) + 2}${t.slice(4)}`;
  const all = dueDates({ ...c, end_date: null }, far);
  return all.find((d) => d > t) || null;
}

// دورات البرنامج الحالي: الاستحقاقات بعد تاريخ البداية حصراً، حتى أول استحقاق ≥ اليوم (الدورة الحالية)
function cycleInfo(c, t = today()) {
  if (c.frequency === 'ONE_TIME') return { dates: [], cycleEnd: null, prevEnd: null };
  const far = `${Number(t.slice(0, 4)) + 2}${t.slice(4)}`;
  const all = dueDates({ ...c, end_date: null }, far).filter((d) => d > String(c.start_date).slice(0, 10));
  let idx = all.findIndex((d) => d >= t);
  if (idx < 0) idx = all.length - 1;
  let dates = idx >= 0 ? all.slice(0, idx + 1) : [];
  // تاريخ الانتهاء يوقف الدورات بعده
  if (c.end_date) dates = dates.filter((d) => d <= c.end_date);
  const cycleEnd = dates.length ? dates[dates.length - 1] : null;
  const prevEnd = dates.length > 1 ? dates[dates.length - 2] : null;
  return { dates, cycleEnd, prevEnd };
}

// المدفوع بعملة الالتزام (الدولار بمبلغه بالدولار)
function sumPaid(db, c, from, to) {
  const cur = c.currency === 'USD' ? 'USD' : 'IQD';
  const where = ['commitment_id = ?'];
  const args = [c.id];
  if (from) { where.push('date(at) >= ?'); args.push(from); }
  if (to) { where.push('date(at) <= ?'); args.push(to); }
  const expr = cur === 'USD' ? "COALESCE(SUM(CASE WHEN currency = 'USD' THEN COALESCE(amount_currency, 0) ELSE 0 END),0)" : 'COALESCE(SUM(amount_iqd),0)';
  return Number(db.val(`SELECT ${expr} FROM commitment_payments WHERE ${where.join(' AND ')}`, ...args)) || 0;
}

function enrich(db, c) {
  const t = today();
  const dates = dueDates(c, t);
  const cycles = dates.length;
  const amount = Number(c.amount_iqd) || 0;
  const known = c.amount_known === undefined || c.amount_known === null ? 1 : Number(c.amount_known);
  const due = known ? cycles * amount : 0;
  const paidAll = sumPaid(db, c);
  const paidIqd = Number(db.val('SELECT COALESCE(SUM(amount_iqd),0) FROM commitment_payments WHERE commitment_id = ?', c.id)) || 0;
  const count = Number(db.val('SELECT COUNT(*) FROM commitment_payments WHERE commitment_id = ?', c.id)) || 0;
  // رصيد البرنامج الحالي
  let credit = null;
  let paidThisCycle = 0;
  const ci = cycleInfo(c, t);
  const start = String(c.start_date).slice(0, 10);
  if (c.frequency === 'ONE_TIME') {
    credit = known && amount ? Math.round((paidAll - amount) * 100) / 100 : null;
    paidThisCycle = paidAll;
  } else {
    if (known && amount && ci.cycleEnd) {
      const paid = sumPaid(db, c, start, ci.cycleEnd);
      credit = Math.round((paid - amount * ci.dates.length) * 100) / 100;
    } else if (known && amount) {
      credit = Math.round(sumPaid(db, c, start, null) * 100) / 100;
    }
    if (ci.cycleEnd) {
      paidThisCycle = ci.prevEnd
        ? Number(db.val(`SELECT ${c.currency === 'USD' ? "COALESCE(SUM(CASE WHEN currency = 'USD' THEN COALESCE(amount_currency,0) ELSE 0 END),0)" : 'COALESCE(SUM(amount_iqd),0)'}
            FROM commitment_payments WHERE commitment_id = ? AND date(at) > ? AND date(at) <= ?`, c.id, ci.prevEnd, ci.cycleEnd)) || 0
        : sumPaid(db, c, start, ci.cycleEnd);
    }
  }
  return {
    ...c,
    cycles_due: cycles,
    total_due_iqd: due,
    total_paid_iqd: paidIqd,
    remaining: due - (c.currency === 'USD' ? paidAll : paidIqd), // موجب = مستحق، سالب = مدفوع مقدماً (بعملة الالتزام)
    last_due_date: dates[dates.length - 1] || null,
    // ===== حقول البرنامج الحالي =====
    title: c.name,
    description: c.notes,
    amount,
    currency_code: c.currency || 'IQD',
    is_amount_known: !!known,
    recurrence_type: c.frequency,
    recurrence_day: c.due_day,
    is_active: !!c.active,
    cash_account_id: c.default_box_id,
    cash_account_name: c.box_name || null,
    parent_title: c.parent_name || null,
    next_due_date: c.active ? ci.cycleEnd : null,
    credit_balance: credit,
    paid_this_cycle: Math.round(paidThisCycle * 100) / 100,
    total_paid: Math.round(paidAll * 100) / 100,
    payment_count: count,
  };
}

function list(db) {
  return db.all(`SELECT c.*, p.name AS parent_name, b.name AS box_name FROM commitments c LEFT JOIN commitments p ON p.id = c.parent_id
    LEFT JOIN cash_boxes b ON b.id = c.default_box_id ORDER BY c.active DESC, COALESCE(c.parent_id, c.id), c.id`).map((c) => enrich(db, c));
}

function get(db, id) {
  const c = db.get(`SELECT c.*, p.name AS parent_name, b.name AS box_name FROM commitments c LEFT JOIN commitments p ON p.id = c.parent_id
    LEFT JOIN cash_boxes b ON b.id = c.default_box_id WHERE c.id = ?`, id);
  return c ? enrich(db, c) : null;
}

module.exports = {
  dueDates, enrich, list, get, nextDue, cycleInfo,
};
