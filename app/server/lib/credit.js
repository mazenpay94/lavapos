// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// التأخير وقرار الدين لكل زبون، من فواتيره وتسديداته فقط (نصيحة لا تمنع البيع).
// الدفعة المربوطة بفاتورة تسددها هي، والباقي يسدد الأقدم فالأقدم. السماح يُنقص الدين ولا يُحسب تسديداً سريعاً.
const F = require('./fx');
const { num, getSetting } = require('./util');

const DAY = 86400000;
const ms = (s) => new Date(String(s).replace(' ', 'T')).getTime();
const clamp = (x) => Math.max(0, Math.min(1, x));
const daysBetween = (a, b) => Math.max(0, Math.floor((b - a) / DAY));
const creditDays = (db) => Math.min(365, Math.max(1, Math.round(num(getSetting(db, 'credit_days', '30'))) || 30));

// ذمة واحدة: inv = [{cart, at, amount}] ، pay = [{cart, at, amount, waiver}] بعملة الذمة
function settle(inv, pay) {
  const list = inv.filter((x) => x.amount > 0).map((x) => ({ ...x, left: x.amount })).sort((a, b) => a.at - b.at);
  const byCart = new Map(list.map((x) => [x.cart, x]));
  const paid = []; // [أيام التسديد، المبلغ]
  const pool = inv.filter((x) => x.amount < 0).map((x) => ({ at: x.at, amount: -x.amount, waiver: 1 }));
  const extra = []; // دفعة سالبة = دين رجع على الزبون
  const take = (x, p, max) => {
    const a = Math.min(x.left, max);
    if (a <= 0) return 0;
    x.left -= a;
    if (!p.waiver) paid.push([daysBetween(x.at, p.at), a]);
    return a;
  };
  pay.slice().sort((a, b) => a.at - b.at).forEach((p) => {
    if (p.amount < 0) { extra.push({ at: p.at, left: -p.amount }); return; }
    const x = p.cart && byCart.get(p.cart);
    const rest = p.amount - (x ? take(x, p, p.amount) : 0);
    if (rest > 0) pool.push({ ...p, amount: rest });
  });
  const open = [...list, ...extra].sort((a, b) => a.at - b.at);
  let i = 0;
  pool.sort((a, b) => a.at - b.at).forEach((p) => {
    let rest = p.amount;
    while (rest > 0.004 && i < open.length) {
      rest -= take(open[i], p, rest);
      if (open[i].left <= 0.004) i += 1; else break;
    }
  });
  return { open: open.filter((x) => x.left > 0.004), paid };
}

function evaluate(orders, pays, { limit, rate, now }) {
  const acc = { open: [], paid: [] };
  for (const c of ['IQD', 'USD']) {
    const k = c === 'USD' ? rate : 1; // للجمع بين الذمتين بالدينار
    const r = settle(orders.filter((o) => F.cur(o.currency) === c).map((o) => ({ cart: o.cart_id, at: ms(o.at), amount: Number(o.amount) || 0 })),
      pays.filter((p) => F.cur(p.debt_currency) === c).map((p) => ({ cart: p.cart_id, at: ms(p.at), amount: F.paidOf(p), waiver: p.is_waiver })));
    r.open.forEach((x) => acc.open.push([daysBetween(x.at, now), x.left * k]));
    r.paid.forEach(([d, a]) => acc.paid.push([d, a * k]));
  }
  const sum = (l) => l.reduce((s, x) => s + x[1], 0);
  const avg = (l) => (sum(l) > 0 ? l.reduce((s, x) => s + x[0] * x[1], 0) / sum(l) : null);
  const debt = sum(acc.open);
  const age = acc.open.reduce((m, x) => (x[1] >= 1000 ? Math.max(m, x[0]) : m), 0); // عمر أقدم دين (باقٍ أقل من ألف دينار لا يُحسب تأخيراً)
  const late = debt >= 1 ? Math.max(0, age - limit) : 0;
  const payDays = avg(acc.paid);
  const good = orders.filter((o) => o.amount > 0);
  const out = {
    debt_age: debt >= 1 ? age : 0, late_days: late, pay_days: payDays === null ? null : Math.round(payDays), limit,
  };
  // زبون بلا تاريخ كافٍ: أقل من 3 فواتير، ولم يتأخر بعد
  if (!good.length || (good.length < 3 && !late)) return { ...out, verdict: 'NEW', score: null };
  const first = Math.min(...good.map((o) => ms(o.at)));
  const tenure = daysBetween(first, now);
  const months = Math.min(3, Math.max(1, tenure / 30));
  const monthly = good.filter((o) => now - ms(o.at) <= 90 * DAY).reduce((s, o) => s + o.amount * (F.cur(o.currency) === 'USD' ? rate : 1), 0) / months;
  const down = (x, from, to) => clamp((to - x) / (to - from)); // 1 عند from أو أقل، و0 عند to أو أكثر
  const speed = avg([...acc.paid, ...acc.open.filter((x) => x[0] > limit)]) ?? limit; // المتأخر غير المسدد يدخل بالسرعة
  const load = debt < 1 ? 0 : (monthly > 0 ? debt / monthly : 9);
  const score = Math.round(40 * down(speed, limit / 2, limit * 2) + 30 * down(late, 0, limit) + 20 * down(load, 1, 3) + 10 * clamp(tenure / 180));
  const verdict = late >= limit || score < 45 ? 'NO' : (late > 0 || score < 70 ? 'CAUTION' : 'YES');
  return { ...out, verdict, score };
}

// ids فارغ = كل الزبائن. يرجع Map: رقم الزبون ⇐ {verdict, late_days, debt_age, pay_days, score, limit}
function creditOf(db, ids = null) {
  if (ids && !ids.length) return new Map();
  const w = ids ? `AND customer_id IN (${ids.map(() => '?').join(',')})` : '';
  const a = ids || [];
  const orders = new Map(); const pays = new Map();
  const push = (m, x) => { const l = m.get(x.customer_id); if (l) l.push(x); else m.set(x.customer_id, [x]); };
  db.all(`SELECT customer_id, cart_id, currency, MIN(created_at) AS at, SUM(CASE WHEN currency = 'USD' THEN total_cur ELSE total_iqd END) AS amount
    FROM orders WHERE channel = 'offline' AND status <> 'CANCELLED' ${w} GROUP BY customer_id, cart_id, currency`, ...a).forEach((x) => push(orders, x));
  db.all(`SELECT customer_id, cart_id, at, is_waiver, amount_iqd, debt_currency, debt_amount FROM customer_payments WHERE 1 = 1 ${w}`, ...a).forEach((x) => push(pays, x));
  const o = { limit: creditDays(db), rate: F.rateOf(db), now: Date.now() };
  const out = new Map();
  (ids || [...new Set([...orders.keys(), ...pays.keys()])]).forEach((id) => out.set(id, evaluate(orders.get(id) || [], pays.get(id) || [], o)));
  return out;
}

module.exports = { creditOf, evaluate };
