// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// الدينار والدولار في البيع والذمم: كل فاتورة وكل ذمة بعملتها.
// أعمدة *_iqd دائماً بالدينار (معادل الفاتورة الدولارية بسعر صرفها)، والدولار نفسه بأعمدة *_cur
const { num, int, getSetting } = require('./util');

const roundTo = (n, k) => { const v = Number(n) || 0; return (Math.sign(v) * Math.round(Math.abs(v) * k * (1 + 1e-12))) / k || 0; };
const r2 = (n) => roundTo(n, 100); // مبالغ الدولار بالسنت
const r3 = (n) => roundTo(n, 1000); // سعر الوحدة بالدولار
const cur = (v) => (v === 'USD' ? 'USD' : 'IQD');
const rateOf = (db, v) => (num(v) > 0 ? num(v) : (num(getSetting(db, 'usd_rate', '1500')) || 1500));

// مجاميع الذمتين (تُستعمل داخل استعلام مجمّع على orders أو customer_payments)
const LIVE = "channel = 'offline' AND status <> 'CANCELLED'";
const DUE_IQD = `SUM(CASE WHEN ${LIVE} AND currency <> 'USD' THEN total_iqd ELSE 0 END)`;
const DUE_USD = `SUM(CASE WHEN ${LIVE} AND currency = 'USD' THEN total_cur ELSE 0 END)`;
const PAID_IQD = "SUM(CASE WHEN debt_currency <> 'USD' THEN amount_iqd ELSE 0 END)";
const PAID_USD = "SUM(CASE WHEN debt_currency = 'USD' THEN debt_amount ELSE 0 END)";

// أرقام الدفعة: cur = المقبوض بعملته، iqd = معادله بالدينار، debt = ما خفّضه من ذمة الدولار (فارغ لذمة الدينار)
function payValues(currency, rate, debtCurrency, amount) {
  const usd = currency === 'USD';
  const r = Number(rate) || 1;
  const a = usd ? r2(amount) : Math.round(Number(amount) || 0);
  return { cur: a, iqd: usd ? Math.round(a * r) : a, debt: debtCurrency === 'USD' ? (usd ? a : r2(a / r)) : null };
}
// كم خفّضت الدفعة من ذمتها، بعملة الذمة
const paidOf = (p) => (p.debt_currency === 'USD' ? Number(p.debt_amount) || 0 : Number(p.amount_iqd) || 0);

// مبالغ سطر الفاتورة بعملته (unit = سعر الكارتون حتى لسطر القطع)
function lineOf(o) {
  return o.currency === 'USD'
    ? {
      currency: 'USD', rate: o.rate, unit: o.unit_price_cur, subtotal: o.subtotal_cur, discount: o.discount_cur, total: o.total_cur,
    }
    : {
      currency: 'IQD', rate: null, unit: o.unit_price_iqd, subtotal: o.subtotal_iqd, discount: o.discount_iqd, total: o.total_iqd,
    };
}

// حساب السطر: price سعر الكارتون أو القطعة، n العدد، advance للدينار فقط
function calcLine(currency, isPiece, price, n, pack, discount, advance = 0) {
  if (currency === 'USD') {
    const p = r3(Math.max(0, num(price)));
    const subtotal = r2(p * n);
    const d = r2(Math.max(0, num(discount)));
    return { unit: isPiece ? r3(p * pack) : p, subtotal, discount: d, total: r2(subtotal - d) };
  }
  const p = Math.max(0, int(price));
  const d = Math.max(0, int(discount));
  return { unit: isPiece ? p * pack : p, subtotal: p * n, discount: d, total: p * n - d - advance };
}

function writeLine(db, id, currency, rate, v) {
  if (currency === 'USD') {
    const subtotal = Math.round(v.subtotal * rate);
    const total = Math.round(v.total * rate);
    db.run(`UPDATE orders SET currency = 'USD', rate = ?, unit_price_cur = ?, subtotal_cur = ?, discount_cur = ?, total_cur = ?,
        unit_price_iqd = ?, subtotal_iqd = ?, discount_iqd = ?, total_iqd = ? WHERE id = ?`,
    rate, v.unit, v.subtotal, v.discount, v.total, Math.round(v.unit * rate), subtotal, subtotal - total, total, id);
    return total;
  }
  db.run(`UPDATE orders SET currency = 'IQD', rate = NULL, unit_price_cur = NULL, subtotal_cur = NULL, discount_cur = NULL, total_cur = NULL,
      unit_price_iqd = ?, subtotal_iqd = ?, discount_iqd = ?, total_iqd = ? WHERE id = ?`, v.unit, v.subtotal, v.discount, v.total, id);
  return v.total;
}

const fmtN = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const money = (n, c) => (c === 'USD' ? `${fmtN(n)}$` : `${fmtN(n)} د.ع`);

module.exports = {
  r2, r3, cur, rateOf, DUE_IQD, DUE_USD, PAID_IQD, PAID_USD, payValues, paidOf, lineOf, calcLine, writeLine, fmtN, money,
};
