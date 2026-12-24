// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// نقطة البيع — مطابقة لنقطة بيع البرنامج الحالي:
// الزبائن (بطاقات) ⇐ حساب الزبون (سجل الفواتير، تسديد دينار/دولار، سماح، سجل الدفعات)
// ⇐ الفاتورة (إنشاء/تعديل/حذف/تم التجهيز) + كل القوائم + سجل السماحات + سجل التعديلات
const { bad, notFound } = require('../http');
const {
  int, num, str, getSetting, audit, arNorm,
} = require('../lib/util');
const { can } = require('../auth');
const O = require('../lib/orders');
const F = require('../lib/fx');
const { STATS } = require('./customers');
const { creditOf } = require('../lib/credit');

const DAY = 86400000;

function posBox(db, id) {
  return int(id) || int(getSetting(db, 'pos_box_id')) || int(getSetting(db, 'default_box_id'))
    || db.val('SELECT id FROM cash_boxes WHERE is_default = 1 AND active = 1 ORDER BY id LIMIT 1')
    || db.val('SELECT id FROM cash_boxes WHERE active = 1 ORDER BY id LIMIT 1');
}

// تسديد (يدخل صندوق نقطة البيع بعملته) أو سماح (بلا صندوق). السالب من تعديل/حذف الفاتورة فقط
function addPayment(db, ctx, customerId, b) {
  const isWaiver = b.is_waiver ? 1 : 0;
  const debtCur = F.cur(b.debt_currency); // الذمة التي تنخفض: دينار أو دولار
  const currency = isWaiver ? debtCur : F.cur(b.currency);
  const rate = currency === 'USD' || debtCur === 'USD' ? F.rateOf(db, b.rate) : 1;
  const v = F.payValues(currency, rate, debtCur, num(b.amount));
  const amountCur = v.cur;
  if (!amountCur || (debtCur === 'USD' && !v.debt)) throw bad('أدخل المبلغ');
  let txId = null;
  const boxId = isWaiver ? null : posBox(db, b.box_id);
  if (!isWaiver) {
    if (!boxId) throw bad('لا يوجد صندوق لنقطة البيع — حدّده من الإعدادات');
    const c = db.get('SELECT name, phone FROM customers WHERE id = ?', customerId);
    txId = db.run('INSERT INTO cash_tx (box_id, currency, amount, type, ref_type, ref_id, notes, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      boxId, currency, amountCur, amountCur >= 0 ? 'SALE_RECEIPT' : 'REFUND', 'customer', customerId,
      `${str(b.notes) || (amountCur >= 0 ? 'تسديد' : 'فرق فاتورة')} — ${c ? (c.name || c.phone) : ''}`, ctx.user.id).id;
  }
  const { id } = db.run(`INSERT INTO customer_payments (customer_id, amount_iqd, is_waiver, currency, amount_currency, rate, box_id, cash_tx_id, notes, user_id, cart_id, debt_currency, debt_amount)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, customerId, v.iqd, isWaiver, currency, amountCur, rate, boxId, txId, str(b.notes) || null, ctx.user.id, b.cart_id || null, debtCur, v.debt);
  return id;
}

// زبون البيع النقدي السريع (بلا اسم): نقدي فقط، ولا يُقيَّد عليه دين
function walkinId(db) {
  return int(getSetting(db, 'walkin_customer_id'));
}
// آخر عملة اختيرت للزبون باسمه تبقى لفاتورته التالية. «زبون نقدي» أناس مختلفون فلا تُحفظ له
function keepCurrency(db, customerId, currency) {
  if (int(customerId) !== walkinId(db)) db.run('UPDATE customers SET sale_currency = ? WHERE id = ?', F.cur(currency), int(customerId));
}
function checkCredit(db, customerId, paymentType) {
  if (paymentType === 'CREDIT' && int(customerId) === walkinId(db)) throw bad('البيع بالآجل يحتاج زبوناً باسمه — أضف الزبون أولاً');
}

// الفاتورة كلها بعملة واحدة: مجموعها بعملتها
function cartTotal(db, cart) {
  const rows = db.all("SELECT * FROM orders WHERE cart_id = ? AND channel = 'offline' AND status <> 'CANCELLED'", cart).map(F.lineOf);
  return F.r2(rows.reduce((s, x) => s + x.total, 0));
}

// حركة صندوق مربوطة بالفاتورة: موجب = مقبوض إضافي، سالب = مرجوع للزبون (لا يتجاوز المقبوض عليها، ومن نفس الصندوق)
function cartCash(db, ctx, customerId, cart, amount, note, currency = 'IQD', rate = null) {
  let amt = currency === 'USD' ? F.r2(amount) : Math.round(amount);
  const linked = F.r2(db.get(`SELECT COALESCE(${currency === 'USD' ? F.PAID_USD : F.PAID_IQD},0) AS paid FROM customer_payments WHERE cart_id = ? AND is_waiver = 0`, cart).paid);
  if (amt < 0) amt = -Math.min(-amt, Math.max(0, linked));
  if (!amt) return 0;
  const last = db.get(`SELECT p.box_id FROM customer_payments p JOIN cash_boxes b ON b.id = p.box_id AND b.active = 1
    WHERE p.cart_id = ? AND p.is_waiver = 0 ORDER BY p.id DESC LIMIT 1`, cart);
  addPayment(db, ctx, customerId, {
    amount: amt, currency, debt_currency: currency, rate, box_id: last ? last.box_id : undefined, notes: note, cart_id: cart,
  });
  return amt;
}

const LINE_SQL = `SELECT o.id, o.order_code, o.cart_id, o.status, o.customer_id, o.product_id, o.product_name, o.sku, o.qty, o.is_piece_sale,
    o.total_pieces, o.pack_size, o.unit_price_iqd, o.subtotal_iqd, o.discount_iqd, o.advance_iqd, o.total_iqd, o.payment_type, o.internal_note,
    o.is_supplied, o.warehouse_id, o.created_at, o.updated_at, o.cost_iqd, u.full_name AS created_by_name,
    o.currency, o.rate, o.unit_price_cur, o.subtotal_cur, o.discount_cur, o.total_cur
  FROM orders o LEFT JOIN users u ON u.id = o.created_by`;

const PAY_SQL = `SELECT p.*, u.full_name AS user_name, uu.full_name AS updated_by_name, b.name AS box_name,
    c.name AS customer_name, c.phone AS customer_phone
  FROM customer_payments p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN users uu ON uu.id = p.updated_by
  LEFT JOIN cash_boxes b ON b.id = p.box_id LEFT JOIN customers c ON c.id = p.customer_id`;

// أسطر الزبون ⇐ فواتير مجمّعة بالسلة (cart_id). حالة الدفع: تسديد الفاتورة النقدية المربوط بها يغطيها أولاً،
// وباقي التسديدات والسماحات تُوزَّع تراكمياً على الأقدم (مثل «مدفوع/مستحق» بالبرنامج الحالي).
// كل ذمة وحدها: تسديد ذمة الدولار يغطي الفواتير الدولارية فقط، ومبالغ الفاتورة (total وmoney) بعملتها
function groupInvoices(lines, payments) {
  const invoices = [];
  const byCart = new Map();
  for (const l of lines) {
    let inv = byCart.get(l.cart_id);
    if (!inv) {
      inv = {
        cart_id: l.cart_id, created_at: l.created_at, updated_at: l.updated_at, lines: [],
      };
      byCart.set(l.cart_id, inv);
      invoices.push(inv);
    }
    l.money = F.lineOf(l);
    inv.lines.push(l);
    if (String(l.created_at) < String(inv.created_at)) inv.created_at = l.created_at;
    if (String(l.updated_at || '') > String(inv.updated_at || '')) inv.updated_at = l.updated_at;
  }
  for (const inv of invoices) {
    const live = inv.lines.filter((l) => l.status !== 'CANCELLED');
    const base = live.length ? live : inv.lines;
    const first = base.reduce((a, b) => (a.order_code < b.order_code ? a : b));
    inv.order_code = inv.lines.reduce((m, l) => Math.min(m, l.order_code), Infinity); // رقم الفاتورة ثابت حتى لو حُذفت مادتها الأولى
    inv.payment_type = first.payment_type;
    inv.created_by_name = first.created_by_name || '';
    inv.creators = [...new Set(base.map((l) => l.created_by_name).filter(Boolean))];
    inv.note = (base.find((l) => l.internal_note) || {}).internal_note || '';
    inv.currency = first.money.currency;
    inv.rate = first.money.rate;
    inv.total = F.r2(live.reduce((s, l) => s + l.money.total, 0));
    inv.total_iqd = live.reduce((s, l) => s + l.total_iqd, 0);
    inv.cancelled = !live.length;
    inv.is_prepared = live.length > 0 && live.every((l) => l.is_supplied);
  }
  const liveCarts = new Map(invoices.filter((i) => !i.cancelled).map((i) => [i.cart_id, i.currency]));
  const linked = new Map();
  const general = { IQD: 0, USD: 0 };
  for (const p of payments) {
    const amt = F.paidOf(p);
    const pc = F.cur(p.debt_currency);
    if (p.cart_id && liveCarts.get(p.cart_id) === pc) linked.set(p.cart_id, (linked.get(p.cart_id) || 0) + amt); else general[pc] += amt;
  }
  const byAge = (a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.order_code - b.order_code;
  const ordered = [...invoices].sort(byAge);
  const due = new Map();
  for (const inv of ordered) {
    if (inv.cancelled) { inv.status = 'CANCELLED'; inv.paid = 0; continue; }
    let rem = F.r2(inv.total - (linked.get(inv.cart_id) || 0));
    if (rem < 0) { general[inv.currency] += -rem; rem = 0; }
    due.set(inv.cart_id, rem);
  }
  for (const inv of ordered) {
    if (inv.cancelled) continue;
    let rem = due.get(inv.cart_id);
    const pool = F.r2(general[inv.currency]);
    if (rem > 0 && pool > 0) { const t = Math.min(rem, pool); rem = F.r2(rem - t); general[inv.currency] = pool - t; }
    inv.paid = F.r2(inv.total - rem);
    inv.status = rem <= 0 ? 'PAID' : (inv.paid > 0 ? 'PARTIAL' : 'UNPAID');
  }
  invoices.sort((a, b) => byAge(b, a));
  return invoices;
}

// توزيع مبلغ على أسطر بنسبة أوزانها (الباقي لأكبرها) — مجموعه مضبوط بالدينار
function splitProportional(total, weights) {
  const n = weights.length;
  if (!total || !n) return weights.map(() => 0);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    const b = Math.floor(total / n);
    const out = weights.map(() => b);
    out[n - 1] += total - b * n;
    return out;
  }
  const out = weights.map((w) => Math.floor((total * w) / sum));
  let rem = total - out.reduce((a, b) => a + b, 0);
  const order = weights.map((w, i) => i).sort((a, b) => weights[b] - weights[a]);
  for (let k = 0; rem > 0; k = (k + 1) % n) { out[order[k]] += 1; rem -= 1; }
  return out;
}

// خصم السطر (null = يبقى كما حُسب) + خصم الفاتورة موزّعاً على الأسطر
function applyDiscounts(db, ids, lineDiscounts, globalDiscount) {
  const rows = ids.map((id) => db.get('SELECT * FROM orders WHERE id = ?', id));
  const usd = rows.length > 0 && rows[0].currency === 'USD';
  const k = usd ? 100 : 1; // الدولار يُوزَّع بالسنت
  const toInt = (v) => Math.max(0, usd ? Math.round(F.r2(num(v)) * 100) : int(v));
  const L = rows.map((o) => {
    const m = F.lineOf(o);
    return { m, sub: Math.round(m.subtotal * k), disc: Math.round(m.discount * k), adv: usd ? 0 : o.advance_iqd };
  });
  const base = L.map((x, i) => (lineDiscounts && lineDiscounts[i] !== null && lineDiscounts[i] !== undefined ? toInt(lineDiscounts[i]) : x.disc));
  const shares = splitProportional(toInt(globalDiscount), L.map((x, i) => Math.max(0, x.sub - base[i] - x.adv)));
  rows.forEach((o, i) => {
    const x = L[i];
    const d = base[i] + shares[i];
    const total = x.sub - d - x.adv;
    if (total < 0) throw bad(`الخصم أكبر من مبلغ المادة ${o.product_name}`);
    if (d !== x.disc) {
      F.writeLine(db, o.id, o.currency, o.rate, {
        unit: x.m.unit, subtotal: x.sub / k, discount: d / k, total: total / k,
      });
    }
  });
}

// إنشاء أسطر فاتورة بعملتها. الدولار: تُنشأ بمعادلها بالدينار ثم تُكتب مبالغها بالدولار
function createLines(db, ctx, input, currency, rate) {
  if (currency !== 'USD') return O.createOrders(db, ctx, input);
  const out = O.createOrders(db, ctx, { ...input, rows: input.rows.map((x) => ({ ...x, price: Math.round(F.r3(num(x.price)) * rate), discount: 0 })) });
  out.ids.forEach((id, i) => {
    const o = db.get('SELECT * FROM orders WHERE id = ?', id);
    const v = F.calcLine('USD', !!o.is_piece_sale, input.rows[i].price, o.is_piece_sale ? o.total_pieces : o.qty, Math.max(1, o.pack_size), 0);
    F.writeLine(db, id, 'USD', rate, v);
  });
  return out;
}

const { fmtN } = F;

// تعديل سطر فاتورة قائم (الكمية/السعر/الخصم/المخزن/الملاحظة/النوع/العملة) مع تسوية المخزون وسجل التعديل
function editLine(db, ctx, o, r, note, ptype, currency, rate) {
  const isPiece = !!o.is_piece_sale;
  const pack = Math.max(1, o.pack_size);
  const n = Math.max(1, int(r.qty, 1));
  const qty = isPiece ? 0 : n;
  const pieces = isPiece ? n : 0;
  const was = F.lineOf(o);
  const now = F.calcLine(currency, isPiece, r.price, n, pack, r.line_discount, o.advance_iqd);
  if (now.total < 0) throw bad(`المبلغ سالب للمادة ${o.product_name}`);
  const wh = int(r.warehouse_id) || o.warehouse_id;
  const qtyChanged = isPiece ? pieces !== o.total_pieces : qty !== o.qty;
  const whChanged = wh !== o.warehouse_id;
  const curChanged = currency !== was.currency;
  const rateChanged = !curChanged && currency === 'USD' && rate !== was.rate;
  const priceChanged = curChanged || now.unit !== was.unit;
  const discChanged = curChanged ? now.discount > 0 || was.discount > 0 : now.discount !== was.discount;
  const noteChanged = (note || null) !== (o.internal_note || null);
  const ptChanged = ptype !== o.payment_type;
  if (!qtyChanged && !whChanged && !priceChanged && !discChanged && !noteChanged && !ptChanged && !rateChanged) return false;
  const uid = ctx.user.id;
  if (qtyChanged || whChanged) O.restoreStock(db, o, uid, 'CANCEL');
  db.run("UPDATE orders SET qty = ?, total_pieces = ?, warehouse_id = ?, internal_note = ?, payment_type = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    qty, pieces, wh, note || null, ptype, o.id);
  const totalIqd = F.writeLine(db, o.id, currency, rate, now);
  if (qtyChanged || whChanged) O.deductStock(db, db.get('SELECT * FROM orders WHERE id = ?', o.id), uid, 'POS');
  const unitShown = (m) => {
    const v = isPiece ? (m.currency === 'USD' ? F.r3(m.unit / pack) : Math.round(m.unit / pack)) : m.unit;
    return `${fmtN(v)}${m.currency === 'USD' ? '$' : ''}`;
  };
  const ch = [];
  if (curChanged) ch.push(currency === 'USD' ? 'العملة: دينار → دولار' : 'العملة: دولار → دينار');
  if (rateChanged) ch.push(`سعر الصرف: ${fmtN(was.rate)} → ${fmtN(rate)}`);
  if (priceChanged) ch.push(`السعر: ${unitShown(was)} → ${unitShown({ ...now, currency })}`);
  if (qtyChanged) ch.push(`الكمية: ${isPiece ? o.total_pieces : o.qty} → ${n}`);
  if (discChanged) ch.push(`الخصم: ${fmtN(was.discount)} → ${fmtN(now.discount)}`);
  if (whChanged) ch.push('المخزن');
  if (noteChanged) ch.push('ملاحظة');
  if (ptChanged) ch.push(ptype === 'CREDIT' ? 'النوع: آجل' : 'النوع: نقدي');
  // كشف التعديل المشبوه (نفس قاعدة البرنامج الحالي): فاتورة أقدم من 24 ساعة + تعديل سعر/كمية/خصم من غير الأدمن
  const ageMs = Date.now() - new Date(String(o.created_at).replace(' ', 'T')).getTime();
  const suspicious = !can(ctx, 'admin') && ageMs > DAY && (priceChanged || qtyChanged || discChanged);
  const text = ch.join(' | ') || 'تعديل';
  O.event(db, o.id, 'EDIT', o.status, o.status, uid, {
    note: suspicious ? `⚠️ تعديل مشبوه (فاتورة عمرها ${Math.floor(ageMs / DAY)} يوم) | ${text}` : text,
    suspicious: suspicious || undefined,
    total: [o.total_iqd, totalIqd],
  });
  return true;
}

function customerStats(db, ids) {
  if (!ids.length) return new Map();
  return new Map(db.all(`SELECT c.id, c.name, c.phone, c.phone2, c.province, c.city, c.address, c.channel, c.notes,
      COALESCE((SELECT ${F.DUE_IQD} FROM orders WHERE customer_id = c.id),0)
        - COALESCE((SELECT ${F.PAID_IQD} FROM customer_payments WHERE customer_id = c.id),0) AS balance_iqd,
      ROUND(COALESCE((SELECT ${F.DUE_USD} FROM orders WHERE customer_id = c.id),0)
        - COALESCE((SELECT ${F.PAID_USD} FROM customer_payments WHERE customer_id = c.id),0), 2) AS balance_usd,
      (SELECT COUNT(DISTINCT cart_id) FROM orders WHERE customer_id = c.id AND channel = 'offline' AND status <> 'CANCELLED' AND is_supplied = 0) AS unprepared_count
    FROM customers c WHERE c.id IN (${ids.map(() => '?').join(',')})`, ...ids).map((x) => [x.id, x]));
}

module.exports = (r) => {
  // زبائن نقطة البيع: الأحدث تعاملاً أولاً، بحث بالاسم/الهاتف/المنطقة، وفلتر «المدينون» (الأعلى ديناً أولاً)
  r.get('/api/pos/customers', (ctx) => {
    const q = ctx.query;
    const lateOnly = q.filter === 'late';
    const dueOnly = q.filter === 'due' || lateOnly;
    // الزبائن بلا اسم (مثل المستوردين من A-Z) يظهرون أيضاً — يُعرض رقمهم بدل الاسم
    const where = ['c.is_archived = 0'];
    let cands = ctx.db.all(`SELECT c.id, c.name, c.phone, c.phone2, c.city, c.province,
        MAX(COALESCE(o.mx, ''), COALESCE(p.mx, ''), c.created_at) AS act, COALESCE(o.due, 0) - COALESCE(p.paid, 0) AS bal,
        ROUND(COALESCE(o.due_usd, 0) - COALESCE(p.paid_usd, 0), 2) AS bal_usd
      FROM customers c
      LEFT JOIN (SELECT customer_id, MAX(created_at) mx, ${F.DUE_IQD} due, ${F.DUE_USD} due_usd FROM orders GROUP BY customer_id) o ON o.customer_id = c.id
      LEFT JOIN (SELECT customer_id, MAX(at) mx, ${F.PAID_IQD} paid, ${F.PAID_USD} paid_usd FROM customer_payments GROUP BY customer_id) p ON p.customer_id = c.id
      WHERE ${where.join(' AND ')}`);
    // المدين: من عليه دين بأي من الذمتين (المجموعان منفصلان، والترتيب بالمعادل)
    const fxRate = F.rateOf(ctx.db);
    const owed = (c) => Math.max(0, c.bal) + Math.max(0, c.bal_usd) * fxRate;
    const debts = cands.filter((c) => c.bal > 0 || c.bal_usd > 0);
    const debt = {
      count: debts.length, total: debts.reduce((x, c) => x + Math.max(0, c.bal), 0), total_usd: F.r2(debts.reduce((x, c) => x + Math.max(0, c.bal_usd), 0)),
    };
    const walkId = walkinId(ctx.db);
    const lateMap = creditOf(ctx.db, debts.filter((c) => c.id !== walkId).map((c) => c.id));
    const lateOf = (c) => (lateMap.get(c.id) || {}).late_days || 0;
    debt.late = debts.filter((c) => lateOf(c) > 0).length;
    if (dueOnly) cands = lateOnly ? debts.filter((c) => lateOf(c) > 0) : debts;
    const s = str(q.search);
    if (s) {
      const latin = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
      const digits = latin.replace(/\D/g, '');
      if (/^[\d\s+\-()]+$/.test(latin) && digits.length >= 3) {
        const d = digits.replace(/^(00964|964)/, '').replace(/^0+/, '');
        cands = cands.filter((c) => String(c.phone || '').includes(d) || String(c.phone2 || '').includes(d));
      } else {
        const toks = arNorm(s).split(/\s+/).filter(Boolean);
        cands = cands.filter((c) => {
          const hay = arNorm(`${c.name} ${c.city || ''} ${c.province || ''} ${c.phone}`);
          return toks.every((t) => hay.includes(t));
        });
      }
    }
    cands.sort((a, b) => (lateOnly ? lateOf(b) - lateOf(a) : 0) || (dueOnly ? owed(b) - owed(a) : 0) || String(b.act).localeCompare(String(a.act)) || b.id - a.id);
    const limit = Math.min(Math.max(int(q.limit, 60), 1), 500);
    const top = cands.slice(0, limit);
    const stats = customerStats(ctx.db, top.map((x) => x.id));
    const walkin = walkId;
    const credit = creditOf(ctx.db, top.map((x) => x.id));
    stats.forEach((c) => {
      c.credit = c.id === walkin ? null : credit.get(c.id);
      const l = c.id === walkin ? null : ctx.db.get(`SELECT MIN(created_at) AS at, MAX(CASE WHEN status <> 'CANCELLED' THEN currency END) AS currency,
        SUM(CASE WHEN status = 'CANCELLED' THEN 0 WHEN currency = 'USD' THEN total_cur ELSE total_iqd END) AS total FROM orders
        WHERE customer_id = ? AND channel = 'offline' GROUP BY cart_id HAVING SUM(status <> 'CANCELLED') > 0 ORDER BY at DESC, MIN(order_code) DESC LIMIT 1`, c.id);
      c.last_invoice_at = l ? l.at : null;
      c.last_invoice_total = l ? F.r2(l.total) : null;
      c.last_invoice_currency = l ? l.currency : null;
    });
    return {
      rows: top.map((x) => stats.get(x.id)).filter(Boolean), total: cands.length, debt, walkin_id: walkinId(ctx.db),
    };
  }, { perm: 'pos' });

  // كتالوج نقطة البيع: المواد الفعّالة بسعر الكارتون وسعر القطعة، مع رصيد كل مخزن
  r.get('/api/pos/products', (ctx) => {
    const db = ctx.db;
    const showCost = can(ctx, 'orders.costs');
    const rows = db.all(`SELECT p.id, p.sku, p.alt_code, p.name, p.pack_size, p.sell_unit, p.sell_price_iqd, p.unit_price_iqd,
        p.sell_price_usd, p.unit_price_usd, p.cost_iqd, p.is_active, s.code AS supplier_code
      FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.is_archived = 0 AND p.is_active = 1 ORDER BY p.name`);
    const stockMap = new Map();
    for (const b of db.all('SELECT product_id, warehouse_id, cartons, loose_pieces FROM stock_balance')) {
      let m = stockMap.get(b.product_id);
      if (!m) { m = { c: 0, l: 0, wh: {} }; stockMap.set(b.product_id, m); }
      m.c += b.cartons;
      m.l += b.loose_pieces;
      m.wh[b.warehouse_id] = [b.cartons, b.loose_pieces];
    }
    rows.forEach((p) => {
      const m = stockMap.get(p.id);
      p.stock_cartons = m ? m.c : 0;
      p.stock_loose = m ? m.l : 0;
      p.stock_wh = m ? m.wh : {};
      if (!showCost) p.cost_iqd = null;
    });
    return {
      rows,
      warehouses: db.all('SELECT id, name, is_default FROM warehouses WHERE active = 1 ORDER BY id'),
      default_warehouse_id: O.primaryWarehouse(db),
      usd_rate: num(getSetting(db, 'usd_rate', '1500')) || 1500,
      show_cost: showCost,
    };
  }, { perm: 'pos' });

  // فاتورة جديدة = طلبات «واصل» بنفس السلة. rows: [{product_id, unit: carton|piece, qty, price, line_discount?, warehouse_id}]
  // currency: IQD|USD (كل أسعار الفاتورة وخصوماتها بعملتها)، وrate سعر صرف الفاتورة الدولارية
  // discount_iqd أو discount = خصم الفاتورة (يتوزع على الأسطر). النقدي يُسدَّد فوراً بصندوق نقطة البيع.
  r.post('/api/pos/invoice', (ctx) => {
    const b = ctx.body;
    if (!b.customer || (!b.customer.id && !b.customer.phone)) throw bad('اختر الزبون');
    let customer = b.customer;
    if (customer.id && !customer.phone) customer = ctx.db.get('SELECT * FROM customers WHERE id = ?', int(customer.id));
    if (!customer) throw bad('الزبون غير موجود');
    checkCredit(ctx.db, customer.id, b.payment_type);
    const rows = (Array.isArray(b.rows) ? b.rows : []).filter((x) => int(x.qty, 1) > 0);
    if (!rows.length) throw bad('لا توجد مواد بكمية أكبر من صفر');
    const currency = F.cur(b.currency);
    const rate = currency === 'USD' ? F.rateOf(ctx.db, b.rate) : null;
    const res = ctx.db.tx(() => {
      const lineMode = currency === 'USD' || rows.some((x) => x.line_discount !== undefined);
      const out = createLines(ctx.db, ctx, {
        channel: 'offline',
        customer,
        rows: lineMode ? rows.map((x) => ({ ...x, discount: 0 })) : rows,
        payment_type: b.payment_type,
        global_discount_iqd: 0,
        warehouse_id: b.warehouse_id,
      }, currency, rate);
      applyDiscounts(ctx.db, out.ids, lineMode ? rows.map((x) => x.line_discount || 0) : null, b.discount !== undefined ? b.discount : b.discount_iqd);
      keepCurrency(ctx.db, out.customer_id, currency);
      if (str(b.note)) ctx.db.run('UPDATE orders SET internal_note = ? WHERE cart_id = ?', str(b.note), out.cart_id);
      if (b.payment_type !== 'CREDIT') {
        const total = cartTotal(ctx.db, out.cart_id);
        const code = ctx.db.val('SELECT MIN(order_code) FROM orders WHERE cart_id = ?', out.cart_id);
        const paid = b.paid_amount !== undefined && b.paid_amount !== '' ? num(b.paid_amount) : total;
        if (paid) {
          addPayment(ctx.db, ctx, out.customer_id, {
            amount: paid, currency, debt_currency: currency, rate, box_id: b.box_id, notes: `فاتورة نقدية #${code}`, cart_id: out.cart_id,
          });
        }
      }
      return out;
    });
    audit(ctx.db, ctx, 'pos.invoice', 'cart', null, { cart: res.cart_id, ids: res.ids });
    return res;
  }, { perm: 'pos' });

  // تعديل فاتورة: الأسطر الغائبة تُلغى (يرجع مخزونها)، المعدّلة تُحدَّث، الجديدة تُنشأ بنفس الفاتورة
  // rows: [{order_id?, product_id, unit, qty, price, line_discount, warehouse_id}]
  r.put('/api/pos/invoices/:cart', (ctx) => {
    const cart = String(ctx.params.cart);
    const b = ctx.body;
    const { db } = ctx;
    const res = db.tx(() => {
      const live = db.all("SELECT * FROM orders WHERE cart_id = ? AND channel = 'offline' AND status <> 'CANCELLED' ORDER BY id", cart);
      if (!live.length) throw notFound('الفاتورة غير موجودة أو محذوفة');
      const first = live[0];
      const rows = (Array.isArray(b.rows) ? b.rows : []).filter((x) => int(x.qty) > 0);
      if (!rows.length) throw bad('الفاتورة فارغة — لحذفها استعمل زر الحذف');
      const note = b.note !== undefined ? (str(b.note) || null) : (first.internal_note || null);
      const ptype = b.payment_type ? (b.payment_type === 'CREDIT' ? 'CREDIT' : 'CASH') : first.payment_type;
      checkCredit(db, first.customer_id, ptype);
      // العملة تبقى كما هي ما لم تُرسل. تبديلها يعيد كتابة الأسطر بأسعار العملة الجديدة
      const oldCur = F.cur(first.currency);
      const currency = b.currency !== undefined ? F.cur(b.currency) : oldCur;
      const rate = currency === 'USD' ? F.rateOf(db, num(b.rate) > 0 ? b.rate : first.rate) : null;
      const oldTotal = cartTotal(db, cart);
      const byId = new Map(live.map((o) => [o.id, o]));
      const used = new Set();
      const keep = [];
      const fresh = [];
      for (const x of rows) {
        const o = byId.get(int(x.order_id));
        if (o && !used.has(o.id) && o.product_id === int(x.product_id) && !!o.is_piece_sale === (x.unit === 'piece')) {
          used.add(o.id);
          keep.push([o, x]);
        } else fresh.push(x);
      }
      const removed = live.filter((o) => !used.has(o.id));
      if (removed.length) {
        O.cancelLines(db, ctx, removed.map((o) => o.id), 'حذف مادة من فاتورة نقطة البيع');
      }
      let edited = 0;
      keep.forEach(([o, x]) => { if (editLine(db, ctx, o, x, note, ptype, currency, rate)) edited += 1; });
      let created = [];
      if (fresh.length) {
        const cust = db.get('SELECT * FROM customers WHERE id = ?', first.customer_id);
        const out = createLines(db, ctx, {
          channel: 'offline', customer: cust, rows: fresh.map((x) => ({ ...x, discount: 0, internal_note: note })), payment_type: ptype,
        }, currency, rate);
        db.run(`UPDATE orders SET cart_id = ? WHERE id IN (${out.ids.map(() => '?').join(',')})`, cart, ...out.ids);
        applyDiscounts(db, out.ids, fresh.map((x) => x.line_discount || 0), 0);
        created = out.ids;
      }
      const invDiscount = b.discount !== undefined ? b.discount : b.discount_iqd;
      if (num(invDiscount) > 0) {
        const ids = db.all("SELECT id FROM orders WHERE cart_id = ? AND channel = 'offline' AND status <> 'CANCELLED' ORDER BY id", cart).map((x) => x.id);
        applyDiscounts(db, ids, null, invDiscount);
      }
      db.run("UPDATE orders SET internal_note = ?, payment_type = ? WHERE cart_id = ? AND channel = 'offline' AND status <> 'CANCELLED'", note, ptype, cart);
      // الصندوق يتبع الفاتورة: النقدية يُقبض/يُرجع فرقها، وتحويلها لآجل يُرجع المقبوض، وتحويل الآجل لنقدي يقبض المتبقي عليها
      const code = db.val('SELECT MIN(order_code) FROM orders WHERE cart_id = ?', cart);
      const cash = { IQD: 0, USD: 0 };
      const wasCash = first.payment_type === 'CASH';
      if (currency !== oldCur) keepCurrency(db, first.customer_id, currency);
      // تبديل العملة: المقبوض بالعملة القديمة يرجع بها، ثم يُقبض المبلغ بالعملة الجديدة
      if (wasCash && currency !== oldCur) cash[oldCur] = cartCash(db, ctx, first.customer_id, cart, -Infinity, `تبديل عملة الفاتورة #${code}`, oldCur, first.rate);
      if (wasCash && ptype === 'CASH' && currency !== oldCur) {
        cash[currency] = cartCash(db, ctx, first.customer_id, cart, cartTotal(db, cart), `فاتورة نقدية #${code}`, currency, rate);
      } else if (wasCash && ptype === 'CASH') {
        const diff = F.r2(cartTotal(db, cart) - oldTotal);
        cash[currency] = cartCash(db, ctx, first.customer_id, cart, diff, `${diff > 0 ? 'فرق زيادة' : 'فرق نقصان'} فاتورة نقدية #${code}`, currency, rate);
      } else if (wasCash) {
        if (currency === oldCur) cash[currency] = cartCash(db, ctx, first.customer_id, cart, -Infinity, `تحويل الفاتورة #${code} إلى آجل`, currency, rate);
      } else if (ptype === 'CASH') {
        const lines = db.all(`${LINE_SQL} WHERE o.customer_id = ? AND o.channel = 'offline'`, first.customer_id);
        const inv = groupInvoices(lines, db.all('SELECT amount_iqd, cart_id, debt_currency, debt_amount FROM customer_payments WHERE customer_id = ?', first.customer_id)).find((x) => x.cart_id === cart);
        cash[currency] = cartCash(db, ctx, first.customer_id, cart, F.r2(inv.total - inv.paid), `فاتورة نقدية #${code}`, currency, rate);
      }
      return {
        removed: removed.length, edited, created: created.length, cash_iqd: cash.IQD, cash_usd: cash.USD,
      };
    });
    audit(db, ctx, 'pos.invoice.edit', 'cart', null, { cart, ...res });
    return { ok: true, cart_id: cart, ...res };
  }, { perm: 'pos' });

  // «تم التجهيز» لفاتورة كاملة
  r.post('/api/pos/invoices/:cart/prepared', (ctx) => {
    const v = ctx.body.value === false || ctx.body.value === 0 || ctx.body.value === '0' ? 0 : 1;
    const n = ctx.db.run(`UPDATE orders SET is_supplied = ?, supplied_at = ${v ? "datetime('now','localtime')" : 'NULL'}, supplied_by = ?
      WHERE cart_id = ? AND channel = 'offline' AND status <> 'CANCELLED'`, v, ctx.user.id, String(ctx.params.cart)).changes;
    if (!n) throw notFound('الفاتورة غير موجودة');
    audit(ctx.db, ctx, v ? 'pos.invoice.prepared' : 'pos.invoice.unprepared', 'cart', null, { cart: ctx.params.cart });
    return { ok: true, value: !!v };
  }, { perm: 'pos' });

  // حذف فاتورة: إلغاء أسطرها، إرجاع مخزونها، وإرجاع ما قُبض عليها نقداً من الصندوق — للأدمن
  r.post('/api/pos/invoices/:cart/cancel', (ctx) => {
    const live = ctx.db.all("SELECT id, customer_id, order_code, currency, rate FROM orders WHERE cart_id = ? AND channel = 'offline' AND status NOT IN ('CANCELLED') ORDER BY id", ctx.params.cart);
    const ids = live.map((x) => x.id);
    if (!ids.length) throw notFound('الفاتورة غير موجودة أو ملغاة');
    const cash = ctx.db.tx(() => {
      O.cancelLines(ctx.db, ctx, ids, 'حذف فاتورة نقطة البيع');
      return cartCash(ctx.db, ctx, live[0].customer_id, String(ctx.params.cart), -Infinity, `حذف الفاتورة #${ctx.db.val('SELECT MIN(order_code) FROM orders WHERE cart_id = ?', String(ctx.params.cart))}`,
        F.cur(live[0].currency), live[0].rate);
    });
    const back = live[0].currency === 'USD' ? { cash_iqd: 0, cash_usd: cash } : { cash_iqd: cash, cash_usd: 0 };
    audit(ctx.db, ctx, 'pos.invoice.cancel', 'cart', null, { cart: ctx.params.cart, ...back });
    return { ok: true, cancelled: ids.length, ...back };
  }, { perm: 'admin' });

  // حساب الزبون: الفواتير (مجمّعة)، الدفعات، آخر سعر لكل مادة
  r.get('/api/pos/customers/:id/account', (ctx) => {
    const id = int(ctx.params.id);
    const c = ctx.db.get(`SELECT * FROM (${STATS}) c WHERE c.id = ?`, id);
    if (!c) throw notFound();
    const lines = ctx.db.all(`${LINE_SQL} WHERE o.customer_id = ? AND o.channel = 'offline' ORDER BY o.id DESC LIMIT ${ctx.query.brief ? 300 : 5000}`, id); // brief: شاشة البيع النقدي تحتاج آخر فاتورة فقط
    const payments = ctx.db.all(`${PAY_SQL} WHERE p.customer_id = ? ORDER BY p.id DESC`, id);
    const invoices = groupInvoices(lines, payments);
    // آخر سعر للكارتون على حدة وللقطعة على حدة
    const last = { carton: {}, piece: {} }; // بالدينار
    const lastUsd = { carton: {}, piece: {} };
    ctx.db.all("SELECT product_id, unit_price_iqd, unit_price_cur, currency, is_piece_sale, pack_size FROM orders WHERE customer_id = ? AND status <> 'CANCELLED' ORDER BY id DESC LIMIT 5000", id)
      .forEach((x) => {
        const usd = x.currency === 'USD';
        const m = (usd ? lastUsd : last)[x.is_piece_sale ? 'piece' : 'carton'];
        const unit = usd ? x.unit_price_cur : x.unit_price_iqd;
        const pk = x.is_piece_sale ? Math.max(1, x.pack_size) : 1;
        if (unit && m[x.product_id] === undefined) m[x.product_id] = usd ? F.r3(unit / pk) : Math.round(unit / pk);
      });
    const lastInv = invoices.find((x) => !x.cancelled);
    c.sale_currency = c.id === walkinId(ctx.db) ? 'IQD' : F.cur(c.sale_currency || (lastInv && lastInv.currency));
    if (!can(ctx, 'orders.costs')) {
      delete c.profit_iqd;
      lines.forEach((l) => { delete l.cost_iqd; });
    }
    return {
      customer: c, credit: c.id === walkinId(ctx.db) ? null : creditOf(ctx.db, [c.id]).get(c.id), invoices, payments, last_prices: last, last_prices_usd: lastUsd, walkin: c.id === walkinId(ctx.db),
    };
  }, { perm: 'pos' });

  // تبديل العملة على فاتورة جديدة يُحفظ للزبون حالاً، حتى لو خرج قبل الحفظ
  r.put('/api/pos/customers/:id/currency', (ctx) => {
    const id = int(ctx.params.id);
    if (!ctx.db.get('SELECT id FROM customers WHERE id = ?', id)) throw notFound();
    keepCurrency(ctx.db, id, ctx.body.currency);
    return { ok: true };
  }, { perm: 'pos' });

  r.post('/api/pos/customers/:id/payments', (ctx) => {
    const id = int(ctx.params.id);
    if (!ctx.db.get('SELECT id FROM customers WHERE id = ?', id)) throw notFound();
    if (!ctx.body.is_waiver && num(ctx.body.amount) < 0) throw bad('أدخل مبلغاً صحيحاً');
    const pid = ctx.db.tx(() => addPayment(ctx.db, ctx, id, ctx.body));
    audit(ctx.db, ctx, ctx.body.is_waiver ? 'pos.waiver' : 'pos.payment', 'customer', id, { amount: ctx.body.amount, currency: ctx.body.currency, debt: F.cur(ctx.body.debt_currency) });
    return { id: pid };
  }, { perm: 'pos' });

  // تعديل مبلغ دفعة (بعملتها، الإشارة تبقى) — للأدمن
  r.put('/api/pos/payments/:id', (ctx) => {
    const p = ctx.db.get('SELECT * FROM customer_payments WHERE id = ?', int(ctx.params.id));
    if (!p) throw notFound();
    const v = Math.abs(num(ctx.body.amount));
    if (!v) throw bad('أدخل مبلغاً صحيحاً');
    const sign = p.amount_iqd < 0 ? -1 : 1;
    const pv = F.payValues(p.currency, p.rate, p.debt_currency, sign * v);
    if (!pv.cur || (p.debt_currency === 'USD' && !pv.debt)) throw bad('أدخل مبلغاً صحيحاً');
    const note = ctx.body.notes !== undefined ? (str(ctx.body.notes) || null) : p.notes;
    ctx.db.tx(() => {
      ctx.db.run("UPDATE customer_payments SET amount_iqd = ?, amount_currency = ?, debt_amount = ?, notes = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?",
        pv.iqd, pv.cur, pv.debt, note, ctx.user.id, p.id);
      if (p.cash_tx_id) ctx.db.run('UPDATE cash_tx SET amount = ? WHERE id = ?', pv.cur, p.cash_tx_id);
    });
    audit(ctx.db, ctx, 'pos.payment.edit', 'customer', p.customer_id, { id: p.id, from: p.amount_currency, to: pv.cur, currency: p.currency });
    return { ok: true };
  }, { perm: 'admin' });

  r.del('/api/pos/payments/:id', (ctx) => {
    const p = ctx.db.get('SELECT * FROM customer_payments WHERE id = ?', int(ctx.params.id));
    if (!p) throw notFound();
    ctx.db.tx(() => {
      if (p.cash_tx_id) ctx.db.run('DELETE FROM cash_tx WHERE id = ?', p.cash_tx_id);
      ctx.db.run('DELETE FROM customer_payments WHERE id = ?', p.id);
    });
    audit(ctx.db, ctx, p.is_waiver ? 'pos.waiver.delete' : 'pos.payment.delete', 'customer', p.customer_id, p);
    return { ok: true };
  }, { perm: 'admin' });

  // سجل السماحات (كل الزبائن)
  r.get('/api/pos/waivers', (ctx) => ({
    rows: ctx.db.all(`${PAY_SQL} WHERE p.is_waiver = 1 ORDER BY p.id DESC LIMIT 2000`),
  }), { perm: 'pos' });

  // تعديل سماح (المبلغ موجب أو سالب + الملاحظة): تعديل غير الأدمن يرفع الاعتماد
  r.put('/api/pos/waivers/:id', (ctx) => {
    const p = ctx.db.get('SELECT * FROM customer_payments WHERE id = ? AND is_waiver = 1', int(ctx.params.id));
    if (!p) throw notFound();
    const pv = F.payValues(p.currency, p.rate, p.debt_currency, num(ctx.body.amount)); // السماح بعملة ذمته
    if (!pv.cur) throw bad('أدخل مبلغاً صحيحاً');
    const note = ctx.body.notes !== undefined ? (str(ctx.body.notes) || null) : p.notes;
    const approved = can(ctx, 'admin') ? p.approved : 0;
    ctx.db.run(`UPDATE customer_payments SET amount_iqd = ?, amount_currency = ?, debt_amount = ?, notes = ?, approved = ?, updated_by = ?, updated_at = datetime('now','localtime')
      WHERE id = ?`, pv.iqd, pv.cur, pv.debt, note, approved, ctx.user.id, p.id);
    audit(ctx.db, ctx, 'pos.waiver.edit', 'customer', p.customer_id, { id: p.id, from: p.amount_currency, to: pv.cur, currency: p.currency });
    return { ok: true };
  }, { perm: 'pos' });

  r.post('/api/pos/waivers/:id/approve', (ctx) => {
    const p = ctx.db.get('SELECT * FROM customer_payments WHERE id = ? AND is_waiver = 1', int(ctx.params.id));
    if (!p) throw notFound();
    const v = p.approved ? 0 : 1;
    ctx.db.run(`UPDATE customer_payments SET approved = ?, approved_by = ?, approved_at = ${v ? "datetime('now','localtime')" : 'NULL'} WHERE id = ?`,
      v, v ? ctx.user.id : null, p.id);
    audit(ctx.db, ctx, v ? 'pos.waiver.approve' : 'pos.waiver.unapprove', 'customer', p.customer_id, { id: p.id });
    return { approved: !!v };
  }, { perm: 'admin' });

  // كل القوائم: آخر فواتير نقطة البيع لكل الزبائن مع حالة الدفع
  r.get('/api/pos/invoices', (ctx) => {
    const { db } = ctx;
    const limit = Math.min(Math.max(int(ctx.query.limit, 300), 1), 2000);
    const carts = db.all(`SELECT cart_id, customer_id FROM orders WHERE channel = 'offline' AND status <> 'CANCELLED'
      GROUP BY cart_id ORDER BY MIN(id) DESC LIMIT ?`, limit);
    const custIds = [...new Set(carts.map((c) => c.customer_id))];
    const inv = new Map();
    for (const cid of custIds) {
      const lines = db.all(`${LINE_SQL} WHERE o.customer_id = ? AND o.channel = 'offline' AND o.status <> 'CANCELLED' ORDER BY o.id DESC`, cid);
      const pays = db.all('SELECT amount_iqd, cart_id, debt_currency, debt_amount FROM customer_payments WHERE customer_id = ?', cid);
      groupInvoices(lines, pays).forEach((g) => inv.set(g.cart_id, g));
    }
    const custs = customerStats(db, custIds);
    const rows = carts.map((c) => {
      const g = inv.get(c.cart_id);
      if (!g) return null;
      const cu = custs.get(c.customer_id) || {};
      return {
        cart_id: g.cart_id,
        order_code: g.order_code,
        created_at: g.created_at,
        customer_id: c.customer_id,
        customer_name: cu.name || '',
        customer_phone: cu.phone || '',
        total: g.total,
        currency: g.currency,
        status: g.status,
        payment_type: g.payment_type,
        lines: g.lines.map((l) => ({
          product_name: l.product_name, qty: l.qty, is_piece_sale: l.is_piece_sale, total_pieces: l.total_pieces,
        })),
      };
    }).filter(Boolean);
    return { rows };
  }, { perm: 'pos' });

  // سجل التعديلات (أحداث طلبات نقطة البيع) — للأدمن، مع فلتر «مشبوه»
  r.get('/api/pos/audit', (ctx) => {
    const page = Math.max(1, int(ctx.query.page, 1));
    const SUS = `e.type = 'EDIT' AND e.details LIKE '%"suspicious":true%'`;
    const where = ["o.channel = 'offline'"];
    if (ctx.query.filter === 'suspicious') where.push(SUS);
    const total = ctx.db.val(`SELECT COUNT(*) FROM order_events e JOIN orders o ON o.id = e.order_id WHERE ${where.join(' AND ')}`);
    const suspicious = ctx.db.val(`SELECT COUNT(*) FROM order_events e JOIN orders o ON o.id = e.order_id WHERE o.channel = 'offline' AND ${SUS}`);
    const rows = ctx.db.all(`SELECT e.id, e.at AS created_at, e.type, e.from_status, e.to_status, e.details, u.full_name AS created_by_name,
        o.order_code, o.cart_id, o.customer_id, COALESCE(NULLIF(c.name,''), o.cust_name) AS customer_name, o.phone AS customer_phone,
        o.product_name, o.qty, o.is_piece_sale, o.total_pieces, o.total_iqd, o.currency, o.total_cur
      FROM order_events e JOIN orders o ON o.id = e.order_id LEFT JOIN users u ON u.id = e.user_id LEFT JOIN customers c ON c.id = o.customer_id
      WHERE ${where.join(' AND ')} ORDER BY e.id DESC LIMIT 50 OFFSET ?`, (page - 1) * 50);
    rows.forEach((x) => {
      let d = {};
      try { d = x.details ? JSON.parse(x.details) : {}; } catch (_) { d = {}; }
      x.note = d.note || '';
      x.suspicious = !!d.suspicious;
      delete x.details;
    });
    return {
      rows, total, page, suspicious,
    };
  }, { perm: 'admin' });

  // آخر سعر بيع للزبون لمادة
  r.get('/api/pos/last-price', (ctx) => {
    const row = ctx.db.get(`SELECT unit_price_iqd, unit_price_cur, currency, is_piece_sale, pack_size, created_at FROM orders WHERE customer_id = ? AND product_id = ? AND channel = 'offline'
      AND status NOT IN ('CANCELLED') ORDER BY id DESC LIMIT 1`, int(ctx.query.customer_id), int(ctx.query.product_id));
    return { last: row };
  }, { perm: 'pos' });
};

module.exports.groupInvoices = groupInvoices;
