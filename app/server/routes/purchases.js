// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// المشتريات (مثل صفحة المشتريات بالبرنامج الحالي):
// الفواتير بفلاترها وصفحاتها ومجاميعها ورصيد المورد السابق، فتح الفاتورة وإنشاؤها وتعديلها (حتى المؤكدة بأثرها على
// المخزون والكلفة) وحذفها، الموردون وتفاصيلهم وحركاتهم، الدفع السريع بأنواعه (دينار/دولار/تحويل عملة/سماح)
// وتعديل الدفعات وحذفها، سجل السماح واعتماده، سجل التغييرات، قائمة الاستلام، الاستلام للمخازن، توزيع المصاريف،
// وطلبية المورد من النواقص.
const { bad, notFound, forbidden } = require('../http');
const {
  int, num, str, getSetting, audit,
} = require('../lib/util');
const { can } = require('../auth');
const stock = require('../lib/stock');
const O = require('../lib/orders');
const landed = require('../lib/landed');

const { allocateLanded, cartonCost } = landed;
const usdRateOf = (db) => num(getSetting(db, 'usd_rate', '1500')) || 1500;
const r2 = (n) => Math.round(n * 100) / 100;

// ===== الذمة =====
// ذمة المورد = فواتيره المؤكدة − كل دفعاته وسماحاته (بعملة الدين)
// مورد «أساسي» وفاتورته الجاهزة (هجرة 018): بضاعة المحل الموجودة أصلاً، فلا دين لها ولا دفع
const baseSupplierId = (db) => int(getSetting(db, 'base_supplier_id', '0'));
const baseInvoiceId = (db) => int(getSetting(db, 'base_invoice_id', '0'));

function supplierBalance(db, sid) {
  if (sid && int(sid) === baseSupplierId(db)) return { iqd: 0, usd: 0, balance_iqd: 0, balance_usd: 0 };
  const inv = db.get("SELECT COALESCE(SUM(total_iqd),0) iqd, COALESCE(SUM(total_usd),0) usd FROM purchase_invoices WHERE supplier_id = ? AND status = 'CONFIRMED' AND is_deleted = 0", sid);
  const pay = db.get(`SELECT
      COALESCE(SUM(CASE WHEN COALESCE(debt_currency, currency) = 'USD' THEN 0 ELSE COALESCE(debt_amount, amount) END),0) iqd,
      COALESCE(SUM(CASE WHEN COALESCE(debt_currency, currency) = 'USD' THEN COALESCE(debt_amount, amount) ELSE 0 END),0) usd
    FROM supplier_payments WHERE supplier_id = ?`, sid);
  const iqd = Math.round(inv.iqd - pay.iqd);
  const usd = r2(inv.usd - pay.usd);
  return {
    iqd, usd, balance_iqd: iqd, balance_usd: usd,
  };
}

function recalcInvoice(db, id) {
  const inv = db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
  if (!inv) return;
  const t = db.get(`SELECT COALESCE(SUM(CASE WHEN currency='IQD' THEN line_total ELSE 0 END),0) iqd,
                           COALESCE(SUM(CASE WHEN currency='USD' THEN line_total ELSE 0 END),0) usd FROM purchase_invoice_items WHERE invoice_id = ?`, id);
  const paid = db.get('SELECT COALESCE(SUM(applied_iqd),0) iqd, COALESCE(SUM(applied_usd),0) usd FROM supplier_payment_invoices WHERE invoice_id = ?', id);
  const totalIqd = Math.round(t.iqd);
  const totalUsd = r2(t.usd);
  if (inv.supplier_id === baseSupplierId(db)) { paid.iqd = totalIqd; paid.usd = totalUsd; }
  const isBase = id === baseInvoiceId(db);
  let ps = isBase ? 'PAID' : 'UNPAID';
  if (!isBase && (totalIqd > 0 || totalUsd > 0) && paid.iqd >= totalIqd && paid.usd >= totalUsd - 0.009) ps = 'PAID';
  else if (!isBase && (paid.iqd > 0 || paid.usd > 0)) ps = 'PARTIAL';
  db.run('UPDATE purchase_invoices SET total_iqd = ?, total_usd = ?, paid_iqd = ?, paid_usd = ?, payment_status = ? WHERE id = ?',
    totalIqd, totalUsd, paid.iqd, r2(paid.usd), ps, id);
  const rec = db.get('SELECT COALESCE(SUM(qty),0) q, COALESCE(SUM(qty_received),0) r FROM purchase_invoice_items WHERE invoice_id = ?', id);
  if (inv.status === 'CONFIRMED') {
    const rs = isBase && rec.q <= 0 ? 'RECEIVED' : rec.r <= 0 ? 'NOT_RECEIVED' : (rec.r >= rec.q ? 'RECEIVED' : 'PARTIAL');
    db.run('UPDATE purchase_invoices SET receipt_status = ? WHERE id = ?', rs, id);
  }
}

// ===== أسطر الفاتورة =====
// السعر المُدخل قبل الخصم: سعر الكارتون للكراتين (أو سعر القطعة × التعبئة)، وسعر القطعة للقطع.
// الدينار بخصم = floor(السعر × (1 − الخصم)) مثل البرنامج الحالي؛ الدولار بأربع مراتب.
function lineOf(db, it, supplier) {
  const p = stock.product(db, int(it.product_id));
  const isPieces = it.is_pieces ? 1 : 0;
  const qty = Math.round(num(it.qty));
  const pack = Math.max(1, int(it.pack_size) || p.pack_size);
  const currency = it.currency === 'USD' ? 'USD' : 'IQD';
  const has = (v) => v !== undefined && v !== null && v !== '';
  const disc = Math.min(100, Math.max(0, has(it.discount_pct) ? num(it.discount_pct) : num(supplier && supplier.auto_discount_pct)));
  const f = 1 - disc / 100;
  // سعر الكارتون من سعر القطعة (مثل فاتورة شاشة الطلبات): يُقرَّب حتى لا يُسقط floor ديناراً بسبب كسور الحساب
  const fromUnit = num(it.unit_cost) * pack;
  const gross = isPieces ? num(it.unit_cost)
    : (has(it.carton_cost) ? num(it.carton_cost) : (currency === 'USD' ? Math.round(fromUnit * 10000) / 10000 : Math.round(fromUnit * 100) / 100));
  if (gross < 0 || qty < 0) throw bad('لا يمكن إدخال قيم سالبة في الأسعار أو الكميات');
  let net;
  if (currency === 'USD') net = Math.round(gross * f * 10000) / 10000;
  else net = disc > 0 ? Math.floor(gross * f + 1e-9) : r2(gross);
  return {
    product: p,
    product_id: p.id,
    is_pieces: isPieces,
    qty,
    pack,
    currency,
    disc,
    unit: isPieces ? net : net / pack, // صافي القطعة
    carton: isPieces ? net * pack : net, // صافي الكارتون
    line: r2(net * qty),
    gross_unit: isPieces ? gross : gross / pack,
    alt_code: it.alt_code,
  };
}

function insertLine(db, invoiceId, L) {
  return db.run(`INSERT INTO purchase_invoice_items (invoice_id, product_id, is_pieces, qty, pack_size, currency, unit_cost, discount_pct, carton_cost, line_total, gross_unit_cost)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, invoiceId, L.product_id, L.is_pieces, L.qty, L.pack, L.currency, L.unit, L.disc, L.carton, L.line, L.gross_unit).id;
}

function saveItems(db, invoiceId, items, supplier) {
  db.run('DELETE FROM purchase_invoice_items WHERE invoice_id = ?', invoiceId);
  for (const it of items || []) {
    if (!int(it.product_id)) continue;
    const L = lineOf(db, it, supplier);
    if (L.qty <= 0) continue;
    insertLine(db, invoiceId, L);
  }
}

// مورد المنتجات يصير مورد الفاتورة، والكود البديل يُحفظ على المنتج إن تغيّر (مثل البرنامج الحالي)
function touchProducts(db, items, supplierId) {
  const base = supplierId === baseSupplierId(db);
  for (const it of items || []) {
    const pid = int(it.product_id);
    if (!pid) continue;
    db.run(`UPDATE products SET supplier_id = ?, updated_at = datetime('now','localtime') WHERE id = ? AND (supplier_id IS NULL${base ? '' : ' OR supplier_id <> ?'})`, ...(base ? [supplierId, pid] : [supplierId, pid, supplierId]));
    if (it.alt_code !== undefined && it.alt_code_changed) db.run("UPDATE products SET alt_code = ?, updated_at = datetime('now','localtime') WHERE id = ?", str(it.alt_code) || null, pid);
  }
}

// كلفة المادة = آخر شراء (نفس صيغة البطاقة)
function updateProductCost(db, ctx, inv, it) {
  const p = stock.product(db, it.product_id);
  const upd = {
    ...p, unit_cost: it.unit_cost, unit_cost_currency: it.currency, usd_rate_snapshot: it.currency === 'USD' ? inv.usd_rate : null,
  };
  const newCost = cartonCost(upd, inv.usd_rate);
  if (newCost !== p.cost_iqd || it.unit_cost !== p.unit_cost || it.currency !== p.unit_cost_currency) {
    db.run("UPDATE products SET unit_cost = ?, unit_cost_currency = ?, usd_rate_snapshot = ?, cost_iqd = ?, updated_at = datetime('now','localtime') WHERE id = ?",
      it.unit_cost, it.currency, upd.usd_rate_snapshot, newCost, p.id);
    db.run('INSERT INTO product_price_history (product_id, user_id, old_cost, new_cost, old_sell, new_sell, old_unit, new_unit, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      p.id, ctx.user.id, p.cost_iqd, newCost, p.sell_price_iqd, p.sell_price_iqd, p.unit_price_iqd, p.unit_price_iqd, `شراء ${inv.invoice_number}`);
  }
}

// استلام بنود فاتورة للمخزن ⇒ دفعات بالكلفة + تحديث كلفة المادة
function receiveItems(db, ctx, inv, warehouseId, lines) {
  const { id: rid } = db.run('INSERT INTO purchase_receipts (invoice_id, warehouse_id, user_id) VALUES (?, ?, ?)', inv.id, warehouseId, ctx.user.id);
  let any = false;
  for (const l of lines) {
    const it = db.get('SELECT * FROM purchase_invoice_items WHERE id = ? AND invoice_id = ?', int(l.item_id), inv.id);
    if (!it) continue;
    const qty = Math.min(int(l.qty), it.qty - it.qty_received);
    if (qty <= 0) continue;
    any = true;
    const p = stock.product(db, it.product_id);
    const rate = it.currency === 'USD' ? inv.usd_rate : 1;
    // كلفة الدفعة = سعر الشراء + المصاريف الفعلية (تغليف)؛ النقل/الحوالة تُوزَّع لاحقاً على الفاتورة
    const pieceCostIqd = it.unit_cost * rate + int(p.actual_expenses_iqd) / it.pack_size;
    stock.stockIn(db, {
      product_id: p.id, warehouse_id: warehouseId, unit: it.is_pieces ? 'piece' : 'carton', qty, piece_cost: pieceCostIqd, type: 'PURCHASE', ref_type: 'purchase', ref_id: inv.id, user_id: ctx.user.id, notes: `فاتورة شراء ${inv.invoice_number}`,
    });
    db.run('INSERT INTO purchase_receipt_items (receipt_id, item_id, product_id, qty) VALUES (?, ?, ?, ?)', rid, it.id, p.id, qty);
    db.run('UPDATE purchase_invoice_items SET qty_received = qty_received + ? WHERE id = ?', qty, it.id);
    updateProductCost(db, ctx, inv, it);
  }
  if (!any) throw bad('لا توجد كميات للاستلام');
  recalcInvoice(db, inv.id);
  return rid;
}

// المخازن التي استُلم فيها بند (صافي بعد أي عكس سابق)
function receivedByWarehouse(db, itemId) {
  return db.all(`SELECT r.warehouse_id, SUM(ri.qty) qty FROM purchase_receipt_items ri JOIN purchase_receipts r ON r.id = ri.receipt_id
    WHERE ri.item_id = ? GROUP BY r.warehouse_id HAVING SUM(ri.qty) > 0 ORDER BY MAX(r.id) DESC`, itemId);
}

function receiptWarehouse(db, inv) {
  return inv.warehouse_id
    || db.val('SELECT warehouse_id FROM purchase_receipts WHERE invoice_id = ? ORDER BY id DESC LIMIT 1', inv.id)
    || inv.target_warehouse_id
    || O.primaryWarehouse(db);
}

// عكس كمية مستلمة من بند (تعديل/حذف فاتورة مؤكدة)
function reverseItem(db, ctx, inv, it, units, note) {
  let left = Math.min(units, it.qty_received);
  if (left <= 0) return;
  const total = left;
  for (const w of receivedByWarehouse(db, it.id)) {
    if (left <= 0) break;
    const t = Math.min(left, w.qty);
    landed.reversePurchase(db, ctx, {
      invoiceId: inv.id, productId: it.product_id, warehouseId: w.warehouse_id, unit: it.is_pieces ? 'piece' : 'carton', qty: t, notes: note,
    });
    const { id: rid } = db.run('INSERT INTO purchase_receipts (invoice_id, warehouse_id, user_id, notes) VALUES (?, ?, ?, ?)', inv.id, w.warehouse_id, ctx.user.id, note);
    db.run('INSERT INTO purchase_receipt_items (receipt_id, item_id, product_id, qty) VALUES (?, ?, ?, ?)', rid, it.id, it.product_id, -t);
    left -= t;
  }
  if (left > 0) {
    // بيانات بلا سجل استلام ⇒ من مخزن الفاتورة
    const wid = receiptWarehouse(db, inv);
    landed.reversePurchase(db, ctx, {
      invoiceId: inv.id, productId: it.product_id, warehouseId: wid, unit: it.is_pieces ? 'piece' : 'carton', qty: left, notes: note,
    });
  }
  db.run('UPDATE purchase_invoice_items SET qty_received = qty_received - ? WHERE id = ?', total, it.id);
  it.qty_received -= total;
}

function invoiceFull(db, id) {
  const inv = db.get(`SELECT i.*, s.name AS supplier_name, s.code AS supplier_code, s.transport_exempt, w.name AS warehouse_name,
      tw.name AS target_warehouse_name, u.full_name AS created_by_name FROM purchase_invoices i
    JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN warehouses w ON w.id = i.warehouse_id LEFT JOIN warehouses tw ON tw.id = i.target_warehouse_id
    LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?`, id);
  if (!inv) throw notFound();
  inv.is_base = inv.id === baseInvoiceId(db);
  inv.items = db.all(`SELECT it.*, p.name AS product_name, p.sku, p.alt_code, p.pack_size AS product_pack_size, p.supplier_id AS product_supplier_id,
      sp.code AS supplier_code
    FROM purchase_invoice_items it JOIN products p ON p.id = it.product_id LEFT JOIN suppliers sp ON sp.id = p.supplier_id
    WHERE it.invoice_id = ? ORDER BY it.id`, id);
  inv.payments = db.all(`SELECT sp.*, spi.applied_iqd, spi.applied_usd, b.name AS box_name FROM supplier_payment_invoices spi
    JOIN supplier_payments sp ON sp.id = spi.payment_id LEFT JOIN cash_boxes b ON b.id = sp.box_id WHERE spi.invoice_id = ? ORDER BY sp.id`, id);
  inv.landed = db.all(`SELECT l.*, u.full_name AS user_name,
      (SELECT COUNT(*) FROM inventory_batches WHERE source_type = 'PURCHASE' AND source_id = l.invoice_id) AS batch_count,
      (SELECT COALESCE(SUM(CASE WHEN is_pieces = 1 THEN qty_received * 1.0 / pack_size ELSE qty_received END),0) FROM purchase_invoice_items WHERE invoice_id = l.invoice_id) AS total_units
    FROM landed_allocations l LEFT JOIN users u ON u.id = l.user_id WHERE l.invoice_id = ? ORDER BY l.id`, id);
  inv.supplier_balance = supplierBalance(db, inv.supplier_id);
  return inv;
}

// ===== الدفعات =====
// تطبيق دفعة على الفواتير: الفاتورة المقصودة أولاً ثم الأقدم غير المسددة؛ الزائد يبقى رصيداً للمورد.
// السماح السالب يزيد الدين: يُنقص المدفوع على الفاتورة المقصودة (أو آخر فاتورة).
function applyPayment(db, pid) {
  const p = db.get('SELECT * FROM supplier_payments WHERE id = ?', pid);
  if (!p) return;
  const cur = p.debt_currency || p.currency;
  let left = num(p.debt_amount ?? p.amount);
  const ins = (invId, a) => db.run('INSERT INTO supplier_payment_invoices (payment_id, invoice_id, applied_iqd, applied_usd) VALUES (?, ?, ?, ?)',
    pid, invId, cur === 'IQD' ? Math.round(a) : 0, cur === 'USD' ? r2(a) : 0);
  if (left < 0) {
    const target = p.invoice_id || db.val("SELECT MAX(id) FROM purchase_invoices WHERE supplier_id = ? AND status = 'CONFIRMED' AND is_deleted = 0", p.supplier_id);
    if (target) { ins(target, left); recalcInvoice(db, target); }
    return;
  }
  const order = [];
  if (p.invoice_id) {
    const t = db.get("SELECT id FROM purchase_invoices WHERE id = ? AND status = 'CONFIRMED' AND is_deleted = 0", p.invoice_id);
    if (t) order.push(t.id);
  }
  for (const r of db.all("SELECT id FROM purchase_invoices WHERE supplier_id = ? AND status = 'CONFIRMED' AND is_deleted = 0 ORDER BY id", p.supplier_id)) {
    if (!order.includes(r.id)) order.push(r.id);
  }
  for (const invId of order) {
    if (left <= 0.0001) break;
    const x = db.get('SELECT total_iqd, total_usd, paid_iqd, paid_usd FROM purchase_invoices WHERE id = ?', invId);
    const due = cur === 'USD' ? x.total_usd - x.paid_usd : x.total_iqd - x.paid_iqd;
    if (due <= 0.0001) continue;
    const ap = Math.min(due, left);
    ins(invId, ap);
    recalcInvoice(db, invId);
    left -= ap;
  }
}

function unapplyPayment(db, pid) {
  const ids = db.all('SELECT DISTINCT invoice_id FROM supplier_payment_invoices WHERE payment_id = ?', pid).map((x) => x.invoice_id);
  db.run('DELETE FROM supplier_payment_invoices WHERE payment_id = ?', pid);
  ids.forEach((id) => recalcInvoice(db, id));
}

// أجور الحوالة تُوزَّع على كلفة بضاعة الفاتورة المستلمة (مثل البرنامج الحالي)، وإلا تبقى مصروفاً
function allocateFee(db, ctx, invoiceId, feeTxId, fee, currency, rate, pid) {
  if (!invoiceId || !feeTxId || !(fee > 0)) return false;
  const inv = db.get("SELECT * FROM purchase_invoices WHERE id = ? AND status = 'CONFIRMED' AND is_deleted = 0", invoiceId);
  if (!inv) return false;
  if (!db.val('SELECT COUNT(*) FROM purchase_invoice_items WHERE invoice_id = ? AND qty_received > 0', inv.id)) return false;
  allocateLanded(db, ctx, inv.id, {
    amount: fee, currency, rate, basis: 'VALUE', category: 'REMITTANCE', no_cash: true, cash_tx_id: feeTxId, keep_estimate: true, notes: `أجور حوالة — دفعة #${pid}`,
  });
  db.run("UPDATE cash_tx SET ref_type = 'purchase', ref_id = ? WHERE id = ?", inv.id, feeTxId);
  return true;
}

function unallocateFee(db, ctx, feeTxId) {
  const la = db.get('SELECT * FROM landed_allocations WHERE cash_tx_id = ?', feeTxId);
  if (!la) return;
  try {
    allocateLanded(db, ctx, la.invoice_id, {
      amount: -la.amount_iqd, currency: 'IQD', basis: la.basis, no_cash: true, no_record: true, allow_negative: true,
    });
  } catch (_) {
    db.run('UPDATE purchase_invoices SET landed_iqd = landed_iqd - ? WHERE id = ?', la.amount_iqd, la.invoice_id);
  }
  db.run('DELETE FROM landed_allocations WHERE id = ?', la.id);
}

// صندوق الدفع: فعّال، و«الصندوق الخاص» (هجرة 013) للأدمن فقط — مثل صفحة المالية
function needPurchaseBox(ctx, id) {
  const b = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ? AND active = 1', int(id));
  if (!b) throw bad('اختر الصندوق');
  if (b.is_private && !can(ctx, 'admin')) throw bad('الصندوق الخاص للأدمن فقط');
  return b;
}

function defaultBox(db, sup) {
  return (sup && sup.default_box_id) || int(getSetting(db, 'default_box_id'))
    || db.val('SELECT id FROM cash_boxes WHERE is_default = 1 AND active = 1 LIMIT 1') || db.val('SELECT id FROM cash_boxes WHERE active = 1 ORDER BY id LIMIT 1');
}

// دفعة أو سماح: currency/amount = النقد الخارج من الصندوق، debt_currency/debt_amount = ما ينقص من ذمة المورد
function createPayment(ctx, sid, b) {
  const { db } = ctx;
  const sup = db.get('SELECT * FROM suppliers WHERE id = ?', sid);
  if (!sup) throw notFound('المورد غير موجود');
  if (sup.id === baseSupplierId(db)) throw bad('«أساسي» لبضاعتك الموجودة أصلاً، ولا دين له حتى تسدده');
  const isDiscount = b.is_discount ? 1 : 0;
  const rate = num(b.rate) || usdRateOf(db);
  const cashCur = b.currency === 'USD' ? 'USD' : 'IQD';
  const tgt = b.debt_currency || b.target_currency;
  const debtCur = tgt === 'USD' || tgt === 'IQD' ? tgt : cashCur;
  const has = (v) => v !== undefined && v !== null && v !== '';
  let cash = num(b.amount);
  let debt = has(b.debt_amount) ? num(b.debt_amount) : null;
  if (isDiscount) {
    debt = debt !== null ? debt : cash;
    if (!debt) throw bad('أدخل المبلغ');
    cash = debt;
  } else {
    if (debt === null) debt = cashCur === debtCur ? cash : (cashCur === 'IQD' ? r2(cash / rate) : Math.round(cash * rate));
    if (!(cash > 0)) cash = cashCur === debtCur ? debt : (debtCur === 'USD' ? Math.round(debt * rate) : r2(debt / rate));
    if (!(cash > 0) || !(debt > 0)) throw bad(cash < 0 || debt < 0 ? 'المبلغ السالب مسموح للسماح فقط، مو للدفع' : 'أدخل المبلغ');
  }
  const boxId = isDiscount ? null : (int(b.box_id) || defaultBox(db, sup));
  if (!isDiscount && !boxId) throw bad('اختر الصندوق');
  if (!isDiscount) needPurchaseBox(ctx, boxId);
  const fee = isDiscount ? 0 : Math.max(0, num(b.transfer_fee));
  // سقف أجور الحوالة (إعداد يحدده الأدمن؛ 0 = بلا سقف) — بعملة الدين: لكل مليون دينار أو لكل 10,000 $ أو جزء منها
  if (fee > 0) {
    const feeDebt = has(b.fee_debt) ? num(b.fee_debt) : (cashCur === debtCur ? fee : (debtCur === 'USD' ? r2(fee / rate) : Math.round(fee * rate)));
    const capRate = num(getSetting(db, debtCur === 'USD' ? 'transfer_fee_per_10000_usd' : 'transfer_fee_per_million_iqd', '0'));
    if (capRate > 0) {
      const maxFee = debtCur === 'USD' ? r2(Math.ceil(Math.abs(debt) / 10000) * capRate) : Math.round(Math.ceil(Math.abs(debt) / 1000000) * capRate);
      if (feeDebt > maxFee + 1e-9) {
        const cur = debtCur === 'USD' ? '$' : 'د.ع';
        const per = debtCur === 'USD' ? '10,000 $ أو جزء منها' : '1,000,000 د.ع أو جزء منها';
        throw bad(`أجور الحوالة ${feeDebt.toLocaleString('en-US')} ${cur} تتجاوز السقف المسموح ${maxFee.toLocaleString('en-US')} ${cur} (${capRate.toLocaleString('en-US')} ${cur} لكل ${per} على مبلغ ${Math.abs(debt).toLocaleString('en-US')} ${cur})`);
      }
    }
  }
  const invoiceId = int(b.invoice_id) || null;
  const inv = invoiceId ? db.get('SELECT id, invoice_number FROM purchase_invoices WHERE id = ?', invoiceId) : null;
  const label = isDiscount ? `سماح (خصم)${inv ? ` - فاتورة #${inv.invoice_number}` : ''}` : `تسديد تاجر — ${sup.name}${inv ? ` - فاتورة #${inv.invoice_number}` : ''}`;
  const res = db.tx(() => {
    let txId = null;
    let feeTx = null;
    if (!isDiscount) {
      txId = db.run("INSERT INTO cash_tx (box_id, currency, amount, type, ref_type, ref_id, notes, user_id) VALUES (?, ?, ?, 'SUPPLIER_PAYMENT', 'supplier', ?, ?, ?)",
        boxId, cashCur, -cash, sid, str(b.notes) || label, ctx.user.id).id;
      if (fee > 0) {
        feeTx = db.run("INSERT INTO cash_tx (box_id, currency, amount, type, category, ref_type, ref_id, notes, user_id) VALUES (?, ?, ?, 'EXPENSE', 'REMITTANCE', 'supplier', ?, ?, ?)",
          boxId, cashCur, -fee, sid, `أجور حوالة — ${sup.name}${inv ? ` - فاتورة #${inv.invoice_number}` : ''}`, ctx.user.id).id;
      }
    }
    const amountIqd = Math.round(cashCur === 'USD' ? cash * rate : cash);
    const { id: pid } = db.run(`INSERT INTO supplier_payments (supplier_id, currency, amount, rate, amount_iqd, is_discount, transfer_fee, box_id, cash_tx_id, fee_tx_id, notes, user_id,
        debt_currency, debt_amount, invoice_id, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sid, cashCur, cash, rate, amountIqd, isDiscount, fee, boxId, txId, feeTx, str(b.notes) || label, ctx.user.id, debtCur, debt, invoiceId,
    isDiscount && can(ctx, 'admin') ? 1 : 0);
    applyPayment(db, pid);
    if (feeTx) allocateFee(db, ctx, invoiceId, feeTx, fee, cashCur, rate, pid);
    const left = debt - db.val(`SELECT COALESCE(SUM(${debtCur === 'USD' ? 'applied_usd' : 'applied_iqd'}),0) FROM supplier_payment_invoices WHERE payment_id = ?`, pid);
    return { id: pid, unapplied: Math.max(0, r2(left)) };
  });
  audit(db, ctx, isDiscount ? 'supplier.discount' : 'supplier.payment', 'supplier', sid, {
    payment: res.id, amount: cash, currency: cashCur, debt, debt_currency: debtCur, invoice_number: inv ? inv.invoice_number : null,
  });
  return { ...res, balance: supplierBalance(db, sid) };
}

function deletePaymentRow(db, ctx, p) {
  unapplyPayment(db, p.id);
  if (p.cash_tx_id) db.run('DELETE FROM cash_tx WHERE id = ?', p.cash_tx_id);
  if (p.fee_tx_id) {
    unallocateFee(db, ctx, p.fee_tx_id);
    db.run('DELETE FROM cash_tx WHERE id = ?', p.fee_tx_id);
  }
  db.run('DELETE FROM supplier_payments WHERE id = ?', p.id);
}

// حذف دفعة يرجّع مبلغها للصندوق ويعيد الذمة (يصلح أيضاً للمالية عند حذف حركة «تسديد تاجر»)
function deleteSupplierPayment(db, ctx, pid) {
  const p = db.get('SELECT * FROM supplier_payments WHERE id = ?', int(pid));
  if (!p) throw notFound('الدفعة غير موجودة');
  db.tx(() => deletePaymentRow(db, ctx, p));
  audit(db, ctx, 'supplier.payment.delete', 'supplier', p.supplier_id, {
    payment: p.id, amount: p.amount, currency: p.currency, debt: p.debt_amount, debt_currency: p.debt_currency, is_discount: p.is_discount,
    invoice_number: p.invoice_id ? db.val('SELECT invoice_number FROM purchase_invoices WHERE id = ?', p.invoice_id) : null,
  });
  return { ok: true, supplier_id: p.supplier_id };
}

// تعديل دفعة: المبلغ/سعر الصرف/الملاحظة ⇒ تُعدَّل حركة الصندوق ويُعاد التطبيق على الفواتير
function updateSupplierPayment(ctx, pid, b) {
  const { db } = ctx;
  const p = db.get('SELECT * FROM supplier_payments WHERE id = ?', int(pid));
  if (!p) throw notFound('الدفعة غير موجودة');
  const cashCur = p.currency;
  const debtCur = p.debt_currency || p.currency;
  const has = (v) => v !== undefined && v !== null && v !== '';
  let rate = has(b.rate) ? num(b.rate) : (p.rate || usdRateOf(db));
  let cash;
  let debt;
  if (p.is_discount) {
    debt = num(has(b.debt_amount) ? b.debt_amount : b.cash_amount);
    if (!debt) throw bad('أدخل المبلغ');
    cash = debt;
  } else if (cashCur === debtCur) {
    cash = num(has(b.cash_amount) ? b.cash_amount : b.debt_amount);
    debt = cash;
  } else {
    cash = num(b.cash_amount);
    if (!(rate > 0)) throw bad('سعر الصرف غير صحيح');
    debt = debtCur === 'USD' ? r2(cash / rate) : Math.round(cash * rate);
    // دينار الذمة يبقى كما أُدخل ما لم يتغيّر الدولار أو السعر
    if (debtCur === 'IQD' && cash === Number(p.amount) && rate === Number(p.rate)) debt = Number(p.debt_amount);
  }
  if (!p.is_discount && !(cash > 0)) throw bad('أدخل المبلغ');
  if (!rate) rate = usdRateOf(db);
  const before = { amount: p.amount, debt_amount: p.debt_amount, rate: p.rate };
  db.tx(() => {
    unapplyPayment(db, p.id);
    db.run(`UPDATE supplier_payments SET amount = ?, debt_amount = ?, rate = ?, amount_iqd = ?, notes = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
      cash, debt, rate, Math.round(cashCur === 'USD' ? cash * rate : cash), has(b.notes) ? (str(b.notes) || null) : p.notes, ctx.user.id, p.id);
    if (p.cash_tx_id) db.run('UPDATE cash_tx SET amount = ? WHERE id = ?', -cash, p.cash_tx_id);
    applyPayment(db, p.id);
  });
  audit(db, ctx, 'supplier.payment.update', 'supplier', p.supplier_id, {
    payment: p.id, debt, debt_currency: debtCur, invoice_number: p.invoice_id ? db.val('SELECT invoice_number FROM purchase_invoices WHERE id = ?', p.invoice_id) : null, changes: { المبلغ: { old: before.amount, new: cash }, 'مبلغ الدين': { old: before.debt_amount, new: debt }, 'سعر الصرف': { old: before.rate, new: rate } },
  });
  return { ok: true, balance: supplierBalance(db, p.supplier_id) };
}

// ===== النواقص (طلبية مورد) =====
// النقص = سالب الرئيسي + ما لا يغطّيه فائض الرئيسي من سالب الثانوي، ناقص المشترى بالطريق
function shortages(db, supplierId) {
  const main = O.primaryWarehouse(db);
  const rows = db.all(`SELECT p.id, p.sku, p.alt_code, p.name, p.pack_size, p.unit_cost, p.unit_cost_currency, p.is_active, p.supplier_id,
      COALESCE((SELECT cartons FROM stock_balance WHERE product_id = p.id AND warehouse_id = ?),0) AS main_bal,
      COALESCE((SELECT SUM(cartons) FROM stock_balance WHERE product_id = p.id AND warehouse_id <> ?),0) AS sec_bal,
      COALESCE((SELECT SUM(it.qty - it.qty_received) FROM purchase_invoice_items it JOIN purchase_invoices i ON i.id = it.invoice_id
                WHERE it.product_id = p.id AND i.status = 'CONFIRMED' AND i.is_deleted = 0 AND it.is_pieces = 0),0) AS in_transit
    FROM products p WHERE p.is_archived = 0 ${supplierId ? 'AND p.supplier_id = ?' : ''}`, ...(supplierId ? [main, main, supplierId] : [main, main]));
  return rows.map((x) => {
    const mainShort = Math.abs(Math.min(0, x.main_bal));
    const secShort = Math.max(0, Math.abs(Math.min(0, x.sec_bal)) - Math.max(0, x.main_bal));
    const deficit = Math.max(0, (x.is_active ? mainShort + secShort : secShort) - x.in_transit);
    return {
      ...x, deficit, need: Math.ceil(deficit), main_neg: x.main_bal < 0, sec_neg: secShort > 0,
    };
  }).filter((x) => x.need > 0);
}

// ===== تعديل الفاتورة =====
// المسودة: تُستبدل بنودها. المؤكدة: تُطبَّق الفروق على المخزون (عكس الزائد، استلام الإضافة للبند المستلم كاملاً)
// وفرق السعر يصحّح كلفة دفعاتها وما بيع منها بأثر رجعي.
function changeSupplier(db, inv, newSid) {
  const pays = db.all('SELECT DISTINCT payment_id FROM supplier_payment_invoices WHERE invoice_id = ?', inv.id).map((x) => x.payment_id);
  for (const pid of pays) {
    const others = db.val('SELECT COUNT(*) FROM supplier_payment_invoices WHERE payment_id = ? AND invoice_id <> ?', pid, inv.id);
    if (!others) {
      db.run('UPDATE supplier_payments SET supplier_id = ? WHERE id = ?', newSid, pid);
      db.run("UPDATE cash_tx SET ref_id = ? WHERE id IN (SELECT cash_tx_id FROM supplier_payments WHERE id = ?) AND ref_type = 'supplier'", newSid, pid);
    } else {
      db.run('DELETE FROM supplier_payment_invoices WHERE payment_id = ? AND invoice_id = ?', pid, inv.id);
    }
  }
  db.run('UPDATE purchase_invoices SET supplier_id = ? WHERE id = ?', newSid, inv.id);
  recalcInvoice(db, inv.id);
}

// إعادة توزيع دفعات المورد على فواتيره (بعد تعديل مبلغ فاتورة أو حذفها أو تأكيدها)
function reapplySupplier(db, sid) {
  const pays = db.all('SELECT id FROM supplier_payments WHERE supplier_id = ? ORDER BY id', sid);
  const invIds = db.all('SELECT id FROM purchase_invoices WHERE supplier_id = ?', sid).map((x) => x.id);
  db.run('DELETE FROM supplier_payment_invoices WHERE payment_id IN (SELECT id FROM supplier_payments WHERE supplier_id = ?)', sid);
  invIds.forEach((id) => recalcInvoice(db, id));
  for (const p of pays) applyPayment(db, p.id);
}

function editInvoice(ctx, id, b) {
  const { db } = ctx;
  const inv = db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
  if (!inv || inv.is_deleted || inv.status === 'CANCELLED') throw notFound('الفاتورة غير موجودة');
  const sup = db.get('SELECT * FROM suppliers WHERE id = ?', int(b.supplier_id) || inv.supplier_id);
  if (!sup) throw bad('يرجى اختيار المورد');
  const isBase = inv.id === baseInvoiceId(db);
  if (isBase && sup.id !== inv.supplier_id) throw bad('الفاتورة الأساسية تبقى باسم «أساسي». لبضاعة من مورد آخر افتح فاتورة شراء جديدة');
  // سعر الصرف للفاتورة الأساسية يُؤخذ عند أول إدخال (تُنشأ قبل أن يحدّد المحل سعره)
  if (isBase && !db.val('SELECT COUNT(*) FROM purchase_invoice_items WHERE invoice_id = ?', inv.id)) {
    inv.usd_rate = num(b.usd_rate) > 0 ? num(b.usd_rate) : usdRateOf(db);
    db.run('UPDATE purchase_invoices SET usd_rate = ? WHERE id = ?', inv.usd_rate, inv.id);
  }
  const changes = {};
  const note = `تعديل فاتورة شراء #${inv.invoice_number}`;
  const oldSupplier = inv.supplier_id;
  db.tx(() => {
    if (sup.id !== inv.supplier_id) {
      const old = db.val('SELECT name FROM suppliers WHERE id = ?', inv.supplier_id);
      changeSupplier(db, inv, sup.id);
      changes['المورد'] = { old, new: sup.name };
      inv.supplier_id = sup.id;
    }
    const meta = [];
    const args = [];
    if (b.receipt_code !== undefined && (str(b.receipt_code) || null) !== (inv.receipt_code || null)) {
      changes['كود الاستلام'] = { old: inv.receipt_code || '', new: str(b.receipt_code) };
      meta.push('receipt_code = ?'); args.push(str(b.receipt_code) || null);
    }
    if (b.notes !== undefined && (str(b.notes) || null) !== (inv.notes || null)) {
      changes['الملاحظة'] = { old: inv.notes || '', new: str(b.notes) };
      meta.push('notes = ?'); args.push(str(b.notes) || null);
    }
    if (b.usd_rate !== undefined && num(b.usd_rate) > 0 && num(b.usd_rate) !== inv.usd_rate && inv.status === 'DRAFT') {
      meta.push('usd_rate = ?'); args.push(num(b.usd_rate));
      inv.usd_rate = num(b.usd_rate);
    }
    if (meta.length) db.run(`UPDATE purchase_invoices SET ${meta.join(', ')} WHERE id = ?`, ...args, inv.id);
    if (Array.isArray(b.items)) {
      const oldItems = db.all('SELECT it.*, p.name AS product_name FROM purchase_invoice_items it JOIN products p ON p.id = it.product_id WHERE it.invoice_id = ? ORDER BY it.id', inv.id);
      if (inv.status === 'DRAFT') {
        saveItems(db, inv.id, b.items, sup);
        changes['البنود'] = { old: `${oldItems.length} صنف`, new: `${db.val('SELECT COUNT(*) FROM purchase_invoice_items WHERE invoice_id = ?', inv.id)} صنف` };
      } else {
        const fully = isBase || inv.receipt_status === 'RECEIVED';
        const wid = receiptWarehouse(db, inv);
        const used = new Set();
        const pick = (raw, L) => {
          const byId = raw.id ? oldItems.find((o) => o.id === int(raw.id) && !used.has(o.id)) : null;
          return byId || oldItems.find((o) => !used.has(o.id) && o.product_id === L.product_id && o.is_pieces === L.is_pieces) || null;
        };
        for (const raw of b.items) {
          if (!int(raw.product_id)) continue;
          const L = lineOf(db, raw, sup);
          const o = pick(raw, L);
          if (o) used.add(o.id);
          if (!o) {
            if (L.qty <= 0) continue;
            const nid = insertLine(db, inv.id, L);
            if (fully) receiveItems(db, ctx, inv, wid, [{ item_id: nid, qty: L.qty }]);
            changes[`+ ${L.product.name}`] = { old: '-', new: `${L.qty}${L.is_pieces ? ' قطعة' : ''}` };
            continue;
          }
          if (o.qty_received > 0) {
            if (L.is_pieces !== o.is_pieces) throw bad(`لا يمكن تبديل كرتون/قطعة لـ«${o.product_name}» بعد استلامها`);
            if (!o.is_pieces && L.pack !== o.pack_size) throw bad(`لا يمكن تغيير تعبئة «${o.product_name}» بعد استلامها`);
          }
          const rate = inv.usd_rate;
          const oldPiece = o.unit_cost * (o.currency === 'USD' ? rate : 1);
          const newPiece = L.unit * (L.currency === 'USD' ? rate : 1);
          const priceChanged = Math.abs(newPiece - oldPiece) > 1e-9;
          if (o.qty_received > 0 && priceChanged) landed.shiftBatchCost(db, inv.id, o.product_id, newPiece - oldPiece);
          if (o.qty_received > L.qty) reverseItem(db, ctx, inv, o, o.qty_received - L.qty, note);
          const wasFull = (isBase || o.qty > 0) && o.qty_received >= o.qty;
          db.run(`UPDATE purchase_invoice_items SET qty = ?, pack_size = ?, currency = ?, unit_cost = ?, discount_pct = ?, carton_cost = ?, line_total = ?, gross_unit_cost = ?, is_pieces = ?
            WHERE id = ?`, L.qty, L.pack, L.currency, L.unit, L.disc, L.carton, L.line, L.gross_unit, L.is_pieces, o.id);
          if (L.qty > o.qty && wasFull) {
            receiveItems(db, ctx, inv, wid, [{ item_id: o.id, qty: L.qty - o.qty }]);
          } else if (o.qty_received > 0 && priceChanged) {
            updateProductCost(db, ctx, inv, { ...o, unit_cost: L.unit, currency: L.currency });
          }
          if (L.qty !== o.qty) changes[`${o.product_name} (الكمية)`] = { old: o.qty, new: L.qty };
          if (Math.abs(L.unit - o.unit_cost) > 1e-9 || L.currency !== o.currency) changes[`${o.product_name} (السعر)`] = { old: `${r2(o.carton_cost)} ${o.currency}`, new: `${r2(L.carton)} ${L.currency}` };
          if (L.disc !== o.discount_pct) changes[`${o.product_name} (الخصم %)`] = { old: o.discount_pct, new: L.disc };
        }
        for (const o of oldItems) {
          if (used.has(o.id) || o.qty === 0) continue;
          if (o.qty_received > 0) reverseItem(db, ctx, inv, o, o.qty_received, note);
          const hasReceipts = db.val('SELECT COUNT(*) FROM purchase_receipt_items WHERE item_id = ?', o.id);
          if (hasReceipts) db.run('UPDATE purchase_invoice_items SET qty = 0, line_total = 0 WHERE id = ?', o.id);
          else db.run('DELETE FROM purchase_invoice_items WHERE id = ?', o.id);
          changes[`- ${o.product_name}`] = { old: o.qty, new: 0 };
        }
      }
      touchProducts(db, b.items, sup.id);
    }
    db.run("UPDATE purchase_invoices SET updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", ctx.user.id, inv.id);
    recalcInvoice(db, inv.id);
    // بعد تغيّر مبلغ الفاتورة أو موردها: تُعاد دفعات المورد على فواتيره (الأقدم أولاً) حتى تبقى الحالات صحيحة
    if (inv.status === 'CONFIRMED') {
      reapplySupplier(db, inv.supplier_id);
      if (oldSupplier !== inv.supplier_id) reapplySupplier(db, oldSupplier);
    }
  });
  audit(db, ctx, 'purchase.update', 'purchase', inv.id, { invoice_number: inv.invoice_number, changes });
  return invoiceFull(db, inv.id);
}

// حذف فاتورة: المسودة تُحذف، والمؤكدة (مدير) يُعكس مخزونها وتُلغى ذمتها وتُحذف دفعاتها المرتبطة بها وحدها
function deleteInvoice(ctx, id) {
  const { db } = ctx;
  const inv = db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
  if (!inv || inv.is_deleted || inv.status === 'CANCELLED') throw notFound('الفاتورة غير موجودة');
  if (inv.id === baseInvoiceId(db)) throw bad('الفاتورة الأساسية ثابتة في البرنامج. احذف منها المواد التي لا تريدها');
  if (inv.status === 'CONFIRMED' && !can(ctx, 'admin')) throw forbidden('حذف الفاتورة المؤكدة للمدير فقط');
  const note = `حذف فاتورة شراء #${inv.invoice_number}`;
  let removedPayments = 0;
  db.tx(() => {
    if (inv.status === 'CONFIRMED') {
      for (const it of db.all('SELECT * FROM purchase_invoice_items WHERE invoice_id = ? AND qty_received > 0', inv.id)) reverseItem(db, ctx, inv, it, it.qty_received, note);
      const pids = new Set([
        ...db.all('SELECT DISTINCT payment_id FROM supplier_payment_invoices WHERE invoice_id = ?', inv.id).map((x) => x.payment_id),
        ...db.all('SELECT id FROM supplier_payments WHERE invoice_id = ?', inv.id).map((x) => x.id),
      ]);
      for (const pid of pids) {
        const p = db.get('SELECT * FROM supplier_payments WHERE id = ?', pid);
        if (!p) continue;
        const others = db.val('SELECT COUNT(*) FROM supplier_payment_invoices WHERE payment_id = ? AND invoice_id <> ?', pid, inv.id);
        if (!others) { deletePaymentRow(db, ctx, p); removedPayments += 1; } else {
          db.run('DELETE FROM supplier_payment_invoices WHERE payment_id = ? AND invoice_id = ?', pid, inv.id);
          if (p.invoice_id === inv.id) db.run('UPDATE supplier_payments SET invoice_id = NULL WHERE id = ?', pid);
        }
      }
    }
    db.run("UPDATE purchase_invoices SET status = 'CANCELLED', is_deleted = 1, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", ctx.user.id, inv.id);
    if (inv.status === 'CONFIRMED') reapplySupplier(db, inv.supplier_id);
  });
  audit(db, ctx, 'purchase.delete', 'purchase', inv.id, { invoice_number: inv.invoice_number, status: inv.status, removed_payments: removedPayments });
  return { ok: true, removed_payments: removedPayments };
}

// ===== سجل التغييرات =====
const AUDIT_ACTIONS = {
  'purchase.create': 'CREATE',
  'purchase.update': 'UPDATE',
  'purchase.target': 'UPDATE',
  'purchase.landed': 'UPDATE',
  'purchase.confirm': 'CONFIRM',
  'purchase.receive': 'CONFIRM',
  'purchase.delete': 'DELETE',
  'purchase.cancel': 'DELETE',
  'supplier.payment': 'PAY',
  'supplier.discount': 'PAY',
  'supplier.payment.update': 'PAY',
  'supplier.payment.delete': 'PAY',
};
const AUDIT_NOTES = {
  'purchase.create': 'إنشاء فاتورة شراء',
  'purchase.update': 'تعديل الفاتورة',
  'purchase.target': 'تغيير المخزن المستهدف',
  'purchase.landed': 'توزيع مصاريف على البضاعة',
  'purchase.confirm': 'تأكيد الفاتورة',
  'purchase.receive': 'استلام بضاعة',
  'purchase.delete': 'حذف الفاتورة',
  'purchase.cancel': 'إلغاء الفاتورة',
  'supplier.payment': 'دفعة للمورد',
  'supplier.discount': 'سماح للمورد',
  'supplier.payment.update': 'تعديل دفعة',
  'supplier.payment.delete': 'حذف دفعة',
};

// مخزن فعّال أو null
function activeWarehouse(db, id) {
  const w = int(id);
  return w && db.get('SELECT id FROM warehouses WHERE id = ? AND active = 1', w) ? w : null;
}

// قواعد التجربة التي طبّقت 012 قبل إضافة «المخزن المستهدف» لها: يُضاف العمود مرة واحدة بنفس تعبئة الهجرة
function ensureSchema(db) {
  const cols = db.all('PRAGMA table_info(purchase_invoices)').map((c) => c.name);
  if (!cols.length || cols.includes('target_warehouse_id')) return;
  db.exec(`ALTER TABLE purchase_invoices ADD COLUMN target_warehouse_id INTEGER;
    UPDATE purchase_invoices SET target_warehouse_id = COALESCE(warehouse_id,
      (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'default_warehouse_id' AND CAST(value AS INTEGER) > 0),
      (SELECT id FROM warehouses WHERE is_default = 1 AND active = 1 ORDER BY id LIMIT 1),
      (SELECT id FROM warehouses WHERE active = 1 ORDER BY id LIMIT 1))
    WHERE target_warehouse_id IS NULL;`);
}

module.exports = (r, base) => {
  if (base && base.db) ensureSchema(base.db);
  // ===== الموردون =====
  r.get('/api/suppliers', (ctx) => {
    const rows = ctx.db.all(`SELECT s.*, b.name AS box_name,
        (SELECT COUNT(*) FROM products WHERE supplier_id = s.id AND is_archived = 0) AS products_count
      FROM suppliers s LEFT JOIN cash_boxes b ON b.id = s.default_box_id ORDER BY s.active DESC, s.name`);
    const base = baseSupplierId(ctx.db);
    rows.forEach((s) => { s.balance = supplierBalance(ctx.db, s.id); s.is_base = s.id === base; if (s.is_base) s.base_invoice_id = baseInvoiceId(ctx.db); });
    return { rows };
  }, { perm: 'purchases' });

  r.post('/api/suppliers', (ctx) => {
    const b = ctx.body;
    const code = str(b.code).toUpperCase();
    if (!code || !str(b.name)) throw bad('يرجى ملء الحقول المطلوبة');
    if (ctx.db.get('SELECT id FROM suppliers WHERE code = ?', code)) throw bad('كود المورد مستعمل');
    const { id } = ctx.db.run('INSERT INTO suppliers (name, code, phone, default_box_id, auto_discount_pct, notes, transport_exempt) VALUES (?, ?, ?, ?, ?, ?, ?)',
      str(b.name), code, str(b.phone) || null, int(b.default_box_id) || null, Math.min(100, Math.max(0, num(b.auto_discount_pct))), str(b.notes) || null, b.transport_exempt ? 1 : 0);
    audit(ctx.db, ctx, 'supplier.create', 'supplier', id);
    return { id };
  }, { perm: 'purchases' });

  r.put('/api/suppliers/:id', (ctx) => {
    const id = int(ctx.params.id);
    const cur = ctx.db.get('SELECT * FROM suppliers WHERE id = ?', id);
    if (!cur) throw notFound();
    const b = ctx.body;
    const code = str(b.code ?? cur.code).toUpperCase();
    const name = str(b.name ?? cur.name);
    if (!code || !name) throw bad('يرجى ملء الحقول المطلوبة');
    if (ctx.db.get('SELECT id FROM suppliers WHERE code = ? AND id <> ?', code, id)) throw bad('كود المورد مستعمل');
    ctx.db.run('UPDATE suppliers SET name = ?, code = ?, phone = ?, default_box_id = ?, auto_discount_pct = ?, notes = ?, active = ?, transport_exempt = ? WHERE id = ?',
      name, code, b.phone !== undefined ? (str(b.phone) || null) : cur.phone, b.default_box_id !== undefined ? (int(b.default_box_id) || null) : cur.default_box_id,
      b.auto_discount_pct !== undefined ? Math.min(100, Math.max(0, num(b.auto_discount_pct))) : cur.auto_discount_pct,
      b.notes !== undefined ? (str(b.notes) || null) : cur.notes, b.active === false ? 0 : (b.active === true ? 1 : cur.active),
      b.transport_exempt !== undefined ? (b.transport_exempt ? 1 : 0) : cur.transport_exempt, id);
    audit(ctx.db, ctx, 'supplier.update', 'supplier', id);
    return { ok: true };
  }, { perm: 'purchases' });

  r.get('/api/suppliers/:id/statement', (ctx) => {
    const id = int(ctx.params.id);
    const s = ctx.db.get('SELECT * FROM suppliers WHERE id = ?', id);
    if (!s) throw notFound();
    const invoices = ctx.db.all(`SELECT i.id, i.invoice_number, i.invoice_date, i.created_at, i.status, i.total_iqd, i.total_usd, i.paid_iqd, i.paid_usd, i.payment_status, i.receipt_status,
        i.supplier_id, w.name AS warehouse_name FROM purchase_invoices i LEFT JOIN warehouses w ON w.id = i.warehouse_id
      WHERE i.supplier_id = ? AND i.status <> 'CANCELLED' AND i.is_deleted = 0 ORDER BY i.id DESC`, id);
    const payments = ctx.db.all('SELECT p.*, b.name AS box_name, u.full_name AS user_name FROM supplier_payments p LEFT JOIN cash_boxes b ON b.id = p.box_id LEFT JOIN users u ON u.id = p.user_id WHERE p.supplier_id = ? ORDER BY p.id DESC', id);
    return {
      supplier: s, balance: supplierBalance(ctx.db, id), invoices, payments,
    };
  }, { perm: 'purchases' });

  // الحركات المالية للمورد (فواتير + تسديدات + سماحات) — تبويب «الحركات المالية» بتفاصيل المورد
  r.get('/api/suppliers/:id/transactions', (ctx) => {
    const id = int(ctx.params.id);
    const inv = ctx.db.all("SELECT id, invoice_number, created_at, total_iqd, total_usd, notes FROM purchase_invoices WHERE supplier_id = ? AND status = 'CONFIRMED' AND is_deleted = 0", id)
      .map((i) => ({
        id: `i${i.id}`, type: 'invoice', reference: `#${i.invoice_number}`, date: i.created_at, amount_iqd: i.total_iqd || null, amount_usd: i.total_usd || null, description: i.notes || 'فاتورة شراء',
      }));
    const pay = ctx.db.all('SELECT * FROM supplier_payments WHERE supplier_id = ?', id).map((p) => {
      const cur = p.debt_currency || p.currency;
      const a = num(p.debt_amount ?? p.amount);
      return {
        id: `p${p.id}`, type: p.is_discount ? 'DISCOUNT' : 'payment', reference: `#${p.id}`, date: p.at, amount_iqd: cur === 'IQD' ? a : null, amount_usd: cur === 'USD' ? a : null, description: p.notes,
      };
    });
    return { rows: [...inv, ...pay].sort((a, b) => String(b.date).localeCompare(String(a.date))) };
  }, { perm: 'purchases' });

  // ===== فواتير الشراء =====
  r.get('/api/purchases', (ctx) => {
    const q = ctx.query;
    const where = ['i.is_deleted = 0'];
    const args = [];
    if (q.supplier_id) { where.push('i.supplier_id = ?'); args.push(int(q.supplier_id)); }
    if (q.status) { where.push('i.status = ?'); args.push(q.status); } else where.push("i.status <> 'CANCELLED'");
    if (q.payment) { where.push('i.payment_status = ?'); args.push(q.payment); }
    if (q.receipt) { where.push('i.receipt_status = ?'); args.push(q.receipt); }
    if (q.from) { where.push('date(i.created_at) >= ?'); args.push(String(q.from).slice(0, 10)); }
    if (q.to) { where.push('date(i.created_at) <= ?'); args.push(String(q.to).slice(0, 10)); }
    if (q.search) {
      const s = str(q.search);
      where.push('(i.invoice_number = ? OR i.receipt_code LIKE ? OR s.name LIKE ?)');
      args.push(int(s), `%${s}%`, `%${s}%`);
    }
    const W = `WHERE ${where.join(' AND ')}`;
    const limit = Math.min(Math.max(int(q.limit, 500), 1), 1000);
    const offset = q.page ? (Math.max(1, int(q.page, 1)) - 1) * limit : Math.max(0, int(q.offset, 0));
    const tot = ctx.db.get(`SELECT COUNT(*) n, COALESCE(SUM(i.total_iqd),0) ti, COALESCE(SUM(i.total_usd),0) tu, COALESCE(SUM(i.paid_iqd),0) pi, COALESCE(SUM(i.paid_usd),0) pu
      FROM purchase_invoices i JOIN suppliers s ON s.id = i.supplier_id ${W}`, ...args);
    const rows = ctx.db.all(`SELECT i.*, s.name AS supplier_name, s.code AS supplier_code, w.name AS warehouse_name, tw.name AS target_warehouse_name, u.full_name AS created_by_name,
        (SELECT COUNT(*) FROM purchase_invoice_items WHERE invoice_id = i.id) AS items_count,
        (SELECT COALESCE(SUM(p2.total_iqd),0) FROM purchase_invoices p2 WHERE p2.supplier_id = i.supplier_id AND p2.status = 'CONFIRMED' AND p2.is_deleted = 0 AND p2.id < i.id)
          - (SELECT COALESCE(SUM(COALESCE(sp.debt_amount, sp.amount)),0) FROM supplier_payments sp WHERE sp.supplier_id = i.supplier_id AND COALESCE(sp.debt_currency, sp.currency) = 'IQD' AND sp.at < i.created_at) AS supplier_previous_iqd,
        (SELECT COALESCE(SUM(p2.total_usd),0) FROM purchase_invoices p2 WHERE p2.supplier_id = i.supplier_id AND p2.status = 'CONFIRMED' AND p2.is_deleted = 0 AND p2.id < i.id)
          - (SELECT COALESCE(SUM(COALESCE(sp.debt_amount, sp.amount)),0) FROM supplier_payments sp WHERE sp.supplier_id = i.supplier_id AND COALESCE(sp.debt_currency, sp.currency) = 'USD' AND sp.at < i.created_at) AS supplier_previous_usd
      FROM purchase_invoices i JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN warehouses w ON w.id = i.warehouse_id LEFT JOIN warehouses tw ON tw.id = i.target_warehouse_id
      LEFT JOIN users u ON u.id = i.created_by
      ${W} ORDER BY i.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    const base = baseSupplierId(ctx.db);
    const baseInv = baseInvoiceId(ctx.db);
    rows.forEach((x) => {
      const own = x.supplier_id === base;
      x.is_base = x.id === baseInv;
      x.no_debt = own;
      x.supplier_previous_iqd = own ? 0 : Math.round(x.supplier_previous_iqd);
      x.supplier_previous_usd = own ? 0 : r2(x.supplier_previous_usd);
    });
    return {
      rows,
      total: tot.n,
      total_count: tot.n,
      sum_total_iqd: Math.round(tot.ti),
      sum_total_usd: r2(tot.tu),
      sum_paid_iqd: Math.round(tot.pi),
      sum_paid_usd: r2(tot.pu),
      limit,
      offset,
    };
  }, { perm: ['purchases', 'inventory.manage'] });

  // ذمم كل الموردين (للمطلوب بشريط الفلاتر وحالة الدفع الفعلية)
  r.get('/api/purchases/balances', (ctx) => ({
    rows: ctx.db.all('SELECT id FROM suppliers').map((s) => ({ supplier_id: s.id, ...supplierBalance(ctx.db, s.id) })),
  }), { perm: 'purchases' });

  // المواد للفاتورة (بحث محلي مثل البرنامج الحالي) مع أرصدة النقص
  r.get('/api/purchases/products', (ctx) => {
    const main = O.primaryWarehouse(ctx.db);
    return {
      rows: ctx.db.all(`SELECT p.id, p.sku, p.alt_code, p.name, p.pack_size, p.unit_cost, p.unit_cost_currency, p.supplier_id, p.is_active, p.sell_price_iqd,
          COALESCE((SELECT cartons FROM stock_balance WHERE product_id = p.id AND warehouse_id = ?),0) AS main_stock_balance,
          COALESCE((SELECT SUM(cartons) FROM stock_balance WHERE product_id = p.id),0) AS stock_balance,
          COALESCE((SELECT SUM(it.qty - it.qty_received) FROM purchase_invoice_items it JOIN purchase_invoices i ON i.id = it.invoice_id
                    WHERE it.product_id = p.id AND i.status = 'CONFIRMED' AND i.is_deleted = 0 AND it.is_pieces = 0),0) AS pending_audit_qty
        FROM products p WHERE p.is_archived = 0 ORDER BY p.name`, main),
    };
  }, { perm: 'purchases' });

  // منتج جديد سريع من فاتورة الشراء
  r.post('/api/purchases/quick-product', (ctx) => {
    const b = ctx.body;
    const sku = str(b.sku).toUpperCase();
    const name = str(b.name);
    if (!sku || !name) throw bad('اسم المنتج ورمزه مطلوبان');
    if (ctx.db.get('SELECT id FROM products WHERE sku = ?', sku)) throw bad(`الرمز ${sku} مستعمل لمنتج آخر`);
    const pack = Math.max(1, int(b.pack_size) || 1);
    const currency = b.unit_cost_currency === 'USD' ? 'USD' : 'IQD';
    const unit = Math.max(0, num(b.unit_cost));
    const p = {
      pack_size: pack, unit_cost: unit, unit_cost_currency: currency, usd_rate_snapshot: currency === 'USD' ? usdRateOf(ctx.db) : null, expenses_iqd: 0, actual_expenses_iqd: 0,
    };
    const cost = cartonCost(p, usdRateOf(ctx.db));
    const sell = Math.max(0, Math.round(num(b.sell_price_iqd)));
    const piece = pack > 1 && int(b.unit_price_iqd) > 0 ? int(b.unit_price_iqd) : Math.round(sell / pack);
    const { id } = ctx.db.run(`INSERT INTO products (sku, alt_code, name, supplier_id, pack_size, unit_cost, unit_cost_currency, usd_rate_snapshot, cost_iqd, sell_price_iqd, unit_price_iqd, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, sku, str(b.alt_code) || null, name, int(b.supplier_id) || null, pack, unit, currency, p.usd_rate_snapshot, cost, sell, piece);
    ctx.db.run('INSERT INTO product_price_history (product_id, user_id, new_cost, new_sell, new_unit, source) VALUES (?, ?, ?, ?, ?, ?)', id, ctx.user.id, cost, sell, piece, 'إنشاء من المشتريات');
    audit(ctx.db, ctx, 'product.create', 'product', id, { sku, name, from: 'purchases' });
    return { product: ctx.db.get('SELECT id, sku, alt_code, name, pack_size, unit_cost, unit_cost_currency, supplier_id, is_active FROM products WHERE id = ?', id) };
  }, { perm: 'purchases' });

  // الصناديق للدفع السريع (بأرصدتها وأجور حوالتها)
  r.get('/api/purchases/boxes', (ctx) => {
    const admin = can(ctx, 'admin');
    return {
      rows: ctx.db.all(`SELECT b.*,
          b.opening_iqd + COALESCE((SELECT SUM(amount) FROM cash_tx WHERE box_id = b.id AND currency = 'IQD' AND is_void = 0),0) AS balance_iqd,
          b.opening_usd + COALESCE((SELECT SUM(amount) FROM cash_tx WHERE box_id = b.id AND currency = 'USD' AND is_void = 0),0) AS balance_usd
        FROM cash_boxes b ORDER BY b.is_default DESC, b.id`)
        .filter((b) => admin || !b.is_private)
        .map((b) => ({
          id: b.id, name: b.name, active: b.active, is_default: b.is_default, is_private: b.is_private ? 1 : 0, transfer_fee_per_million_iqd: b.transfer_fee_per_million_iqd, balance_iqd: b.balance_iqd, balance_usd: b.balance_usd,
        })),
    };
  }, { perm: ['purchases', 'finance'] });

  r.put('/api/purchases/boxes/:id/fee', (ctx) => {
    const id = int(ctx.params.id);
    if (!ctx.db.get('SELECT id FROM cash_boxes WHERE id = ?', id)) throw notFound();
    const rate = Math.max(0, Math.round(num(ctx.body.rate)));
    ctx.db.run('UPDATE cash_boxes SET transfer_fee_per_million_iqd = ? WHERE id = ?', rate, id);
    audit(ctx.db, ctx, 'box.transfer_fee', 'cash_box', id, { rate });
    return { ok: true, rate };
  }, { perm: 'admin' });

  // سجل التغييرات (فواتير الشراء ودفعات الموردين)
  r.get('/api/purchases/audit-log', (ctx) => {
    const acts = Object.keys(AUDIT_ACTIONS);
    const rows = ctx.db.all(`SELECT a.*, u.full_name AS changed_by_name, i.invoice_number AS inv_number FROM audit_log a
        LEFT JOIN users u ON u.id = a.user_id LEFT JOIN purchase_invoices i ON a.entity = 'purchase' AND i.id = a.entity_id
      WHERE a.action IN (${acts.map(() => '?').join(',')}) ORDER BY a.id DESC LIMIT ?`, ...acts, Math.min(int(ctx.query.limit, 300), 1000));
    return {
      rows: rows.map((x) => {
        let d = {};
        try { d = JSON.parse(x.details || '{}') || {}; } catch (_) { d = {}; }
        let note = AUDIT_NOTES[x.action] || x.action;
        if (x.action.startsWith('supplier.') && d.debt !== undefined && d.debt !== null) note += ` — ${num(d.debt).toLocaleString('en-US')} ${d.debt_currency === 'USD' ? '$' : 'د.ع'}`;
        if (x.action === 'purchase.landed' && d.amount) note += ` — ${num(d.amount).toLocaleString('en-US')} د.ع`;
        if (x.action === 'purchase.confirm' && d.direct) note += ' + إدخال مباشر للمخزن';
        return {
          id: x.id,
          changed_at: x.at,
          action: AUDIT_ACTIONS[x.action],
          invoice_number: x.inv_number || d.invoice_number || null,
          note,
          changes: d.changes && typeof d.changes === 'object' && Object.keys(d.changes).length ? d.changes : null,
          changed_by_name: x.changed_by_name,
        };
      }),
    };
  }, { perm: 'purchases' });

  // الدفعات (تبويب المدفوعات) والسماحات (سجل السماح)
  r.get('/api/supplier-payments', (ctx) => {
    const disc = ctx.query.kind === 'discount' ? 1 : 0;
    const where = ['sp.is_discount = ?'];
    const args = [disc];
    if (ctx.query.supplier_id) { where.push('sp.supplier_id = ?'); args.push(int(ctx.query.supplier_id)); }
    const rows = ctx.db.all(`SELECT sp.*, s.name AS supplier_name, s.code AS supplier_code, b.name AS box_name, u.full_name AS created_by_name, ua.full_name AS approved_by_name
      FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id LEFT JOIN cash_boxes b ON b.id = sp.box_id
      LEFT JOIN users u ON u.id = sp.user_id LEFT JOIN users ua ON ua.id = sp.approved_by
      WHERE ${where.join(' AND ')} ORDER BY sp.id DESC LIMIT ?`, ...args, Math.min(int(ctx.query.limit, 300), 2000));
    if (disc) {
      rows.forEach((x) => {
        x.invoices = ctx.db.all(`SELECT i.invoice_number, spi.applied_iqd, spi.applied_usd FROM supplier_payment_invoices spi JOIN purchase_invoices i ON i.id = spi.invoice_id
          WHERE spi.payment_id = ? ORDER BY i.id`, x.id);
      });
    }
    return { rows };
  }, { perm: 'purchases' });

  r.post('/api/supplier-payments/:id/approve', (ctx) => {
    const p = ctx.db.get('SELECT * FROM supplier_payments WHERE id = ?', int(ctx.params.id));
    if (!p) throw notFound();
    const v = p.approved ? 0 : 1;
    ctx.db.run('UPDATE supplier_payments SET approved = ?, approved_by = ? WHERE id = ?', v, v ? ctx.user.id : null, p.id);
    audit(ctx.db, ctx, 'supplier.discount.approve', 'supplier', p.supplier_id, { payment: p.id, approved: v });
    return { ok: true, approved: v };
  }, { perm: 'admin' });

  r.put('/api/supplier-payments/:id', (ctx) => updateSupplierPayment(ctx, ctx.params.id, ctx.body), { perm: 'purchases' });
  r.del('/api/supplier-payments/:id', (ctx) => deleteSupplierPayment(ctx.db, ctx, ctx.params.id), { perm: 'purchases' });

  r.get('/api/purchases/:id', (ctx) => ({ invoice: invoiceFull(ctx.db, int(ctx.params.id)) }), { perm: ['purchases', 'inventory.manage'] });

  // دفعات الفاتورة (نافذة «عرض الدفعات»)
  r.get('/api/purchases/:id/payments', (ctx) => {
    const id = int(ctx.params.id);
    return {
      rows: ctx.db.all(`SELECT sp.*, b.name AS box_name, u.full_name AS created_by_name, u2.full_name AS updated_by_name,
          COALESCE((SELECT SUM(applied_iqd) FROM supplier_payment_invoices WHERE payment_id = sp.id AND invoice_id = ?),0) AS applied_iqd,
          COALESCE((SELECT SUM(applied_usd) FROM supplier_payment_invoices WHERE payment_id = sp.id AND invoice_id = ?),0) AS applied_usd
        FROM supplier_payments sp LEFT JOIN cash_boxes b ON b.id = sp.box_id LEFT JOIN users u ON u.id = sp.user_id LEFT JOIN users u2 ON u2.id = sp.updated_by
        WHERE sp.id IN (SELECT payment_id FROM supplier_payment_invoices WHERE invoice_id = ?) OR sp.invoice_id = ? ORDER BY sp.id`, id, id, id, id),
    };
  }, { perm: 'purchases' });

  // دفع سريع لفاتورة (أو سماح)
  r.post('/api/purchases/:id/pay', (ctx) => {
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ? AND is_deleted = 0', int(ctx.params.id));
    if (!inv) throw notFound('الفاتورة غير موجودة');
    return createPayment(ctx, inv.supplier_id, { ...ctx.body, invoice_id: inv.id });
  }, { perm: 'purchases' });

  r.post('/api/purchases', (ctx) => {
    const b = ctx.body;
    const sup = ctx.db.get('SELECT * FROM suppliers WHERE id = ?', int(b.supplier_id));
    if (!sup) throw bad('يرجى اختيار المورد');
    const type = ['draft', 'confirmed_pending', 'confirmed_direct'].includes(b.invoice_type) ? b.invoice_type : null;
    const confirmIt = type ? type !== 'draft' : !!b.confirm;
    const direct = type ? type === 'confirmed_direct' : !!b.direct_receipt;
    if (direct && !can(ctx, 'admin')) throw forbidden('الإدخال المباشر للمخزن للأدمن فقط');
    const items = (b.items || []).filter((x) => int(x.product_id));
    const id = ctx.db.tx(() => {
      const no = (ctx.db.val('SELECT COALESCE(MAX(invoice_number),0) FROM purchase_invoices') || 0) + 1;
      const wid = direct ? (int(b.warehouse_id) || O.primaryWarehouse(ctx.db)) : null;
      const target = activeWarehouse(ctx.db, b.target_warehouse_id) || activeWarehouse(ctx.db, b.warehouse_id) || wid || O.primaryWarehouse(ctx.db);
      const res = ctx.db.run(`INSERT INTO purchase_invoices (invoice_number, supplier_id, receipt_code, usd_rate, notes, created_by, warehouse_id, target_warehouse_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, no, sup.id, str(b.receipt_code) || null, num(b.usd_rate) || usdRateOf(ctx.db), str(b.notes) || null, ctx.user.id, wid, target);
      saveItems(ctx.db, res.id, items, sup);
      recalcInvoice(ctx.db, res.id);
      touchProducts(ctx.db, items, sup.id);
      return res.id;
    });
    const no = ctx.db.val('SELECT invoice_number FROM purchase_invoices WHERE id = ?', id);
    audit(ctx.db, ctx, 'purchase.create', 'purchase', id, { invoice_number: no, type: type || (confirmIt ? (direct ? 'confirmed_direct' : 'confirmed_pending') : 'draft') });
    if (confirmIt) {
      const out = confirm(ctx, id, { ...b, direct_receipt: direct });
      return { ...out, invoice_number: no };
    }
    return { id, invoice_number: no };
  }, { perm: 'purchases' });

  r.put('/api/purchases/:id', (ctx) => {
    const id = int(ctx.params.id);
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
    if (!inv) throw notFound();
    const full = editInvoice(ctx, id, ctx.body);
    if (ctx.body.confirm && inv.status === 'DRAFT') return confirm(ctx, id, ctx.body);
    return { id, invoice: full };
  }, { perm: 'purchases' });

  // تعديل سريع من تفاصيل الفاتورة: كود الاستلام أو المورد
  r.put('/api/purchases/:id/meta', (ctx) => {
    const id = int(ctx.params.id);
    const b = ctx.body;
    const body = {};
    if (b.receipt_code !== undefined) body.receipt_code = String(b.receipt_code || '').slice(0, 60);
    if (b.supplier_id !== undefined) body.supplier_id = int(b.supplier_id);
    if (b.notes !== undefined) body.notes = b.notes;
    const full = editInvoice(ctx, id, body);
    return { id, invoice: full };
  }, { perm: 'purchases' });

  // المخزن المستهدف (وجهة الاستلام) من عمود «المخزن» بالقائمة
  r.put('/api/purchases/:id/target', (ctx) => {
    const id = int(ctx.params.id);
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
    if (!inv) throw notFound();
    if (inv.is_deleted) throw notFound('الفاتورة غير موجودة');
    const wid = activeWarehouse(ctx.db, ctx.body.warehouse_id);
    if (!wid) throw bad('المخزن غير موجود أو غير مفعّل');
    ctx.db.run("UPDATE purchase_invoices SET target_warehouse_id = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", wid, ctx.user.id, id);
    audit(ctx.db, ctx, 'purchase.target', 'purchase', id, {
      invoice_number: inv.invoice_number,
      changes: { المخزن: { old: ctx.db.val('SELECT name FROM warehouses WHERE id = ?', inv.target_warehouse_id) || '-', new: ctx.db.val('SELECT name FROM warehouses WHERE id = ?', wid) } },
    });
    return { ok: true };
  }, { perm: 'purchases' });

  // قائمة الاستلام طُبعت (الزر يصير أحمر)
  r.post('/api/purchases/:id/printed', (ctx) => {
    ctx.db.run("UPDATE purchase_invoices SET printed_at = COALESCE(printed_at, datetime('now','localtime')) WHERE id = ?", int(ctx.params.id));
    return { ok: true };
  }, { perm: ['purchases', 'inventory.manage'] });

  r.del('/api/purchases/:id', (ctx) => deleteInvoice(ctx, int(ctx.params.id)), { perm: 'purchases' });

  // تأكيد: مع إدخال مباشر للمخزن (الأدمن) أو بانتظار التدقيق المخزني
  function confirm(ctx, id, b) {
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
    if (!inv || inv.is_deleted) throw notFound();
    if (inv.status !== 'DRAFT') throw bad('الفاتورة ليست مسودة');
    if (b.direct_receipt && !can(ctx, 'admin')) throw forbidden('الإدخال المباشر للمخزن للأدمن فقط');
    const items = ctx.db.all('SELECT * FROM purchase_invoice_items WHERE invoice_id = ?', id);
    if (!items.length) throw bad('الفاتورة بلا بنود');
    ctx.db.tx(() => {
      ctx.db.run("UPDATE purchase_invoices SET status = 'CONFIRMED', confirmed_at = datetime('now','localtime'), confirmed_by = ? WHERE id = ?", ctx.user.id, id);
      if (b.direct_receipt) {
        const wid = activeWarehouse(ctx.db, b.warehouse_id) || inv.target_warehouse_id || O.primaryWarehouse(ctx.db);
        ctx.db.run('UPDATE purchase_invoices SET warehouse_id = ? WHERE id = ?', wid, id);
        receiveItems(ctx.db, ctx, { ...inv, status: 'CONFIRMED', warehouse_id: wid }, wid, items.map((it) => ({ item_id: it.id, qty: it.qty })));
      }
      recalcInvoice(ctx.db, id);
      // رصيد سابق للمورد (دفعات زائدة) يُطبَّق على الفاتورة الجديدة
      reapplySupplier(ctx.db, inv.supplier_id);
    });
    audit(ctx.db, ctx, 'purchase.confirm', 'purchase', id, { invoice_number: inv.invoice_number, direct: !!b.direct_receipt });
    return { id, confirmed: true };
  }

  r.post('/api/purchases/:id/confirm', (ctx) => confirm(ctx, int(ctx.params.id), ctx.body), { perm: 'purchases' });

  // استلام (كامل أو جزئي) — من المخزون ⇐ استلام البضائع
  r.post('/api/purchases/:id/receive', (ctx) => {
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', int(ctx.params.id));
    if (!inv || inv.status !== 'CONFIRMED' || inv.is_deleted) throw bad('الفاتورة غير مؤكدة');
    const wid = activeWarehouse(ctx.db, ctx.body.warehouse_id) || inv.target_warehouse_id || inv.warehouse_id || O.primaryWarehouse(ctx.db);
    const rid = ctx.db.tx(() => receiveItems(ctx.db, ctx, inv, wid, ctx.body.items || []));
    audit(ctx.db, ctx, 'purchase.receive', 'purchase', inv.id, { invoice_number: inv.invoice_number, receipt: rid });
    return { receipt_id: rid };
  }, { perm: ['purchases', 'inventory.manage'] });

  r.get('/api/purchases-pending-receipt', (ctx) => ({
    rows: ctx.db.all(`SELECT i.id, i.invoice_number, i.invoice_date, i.receipt_code, s.name AS supplier_name, s.code AS supplier_code, i.receipt_status,
        i.target_warehouse_id, tw.name AS target_warehouse_name,
        (SELECT COALESCE(SUM(qty - qty_received),0) FROM purchase_invoice_items WHERE invoice_id = i.id) AS remaining
      FROM purchase_invoices i JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN warehouses tw ON tw.id = i.target_warehouse_id
      WHERE i.status = 'CONFIRMED' AND i.is_deleted = 0 AND i.receipt_status <> 'RECEIVED' ORDER BY i.id`),
  }), { perm: ['purchases', 'inventory.manage'] });

  // إلغاء قديم (بلا استلام ولا دفعات) — يبقى للتوافق
  r.post('/api/purchases/:id/cancel', (ctx) => {
    const id = int(ctx.params.id);
    const inv = ctx.db.get('SELECT * FROM purchase_invoices WHERE id = ?', id);
    if (!inv) throw notFound();
    if (id === baseInvoiceId(ctx.db)) throw bad('الفاتورة الأساسية ثابتة في البرنامج');
    if (ctx.db.val('SELECT COALESCE(SUM(qty_received),0) FROM purchase_invoice_items WHERE invoice_id = ?', id) > 0) throw bad('استُلم جزء من الفاتورة — لا تُلغى');
    if (ctx.db.val('SELECT COUNT(*) FROM supplier_payment_invoices WHERE invoice_id = ?', id) > 0) throw bad('على الفاتورة دفعات');
    ctx.db.run("UPDATE purchase_invoices SET status = 'CANCELLED' WHERE id = ?", id);
    audit(ctx.db, ctx, 'purchase.cancel', 'purchase', id, { invoice_number: inv.invoice_number });
    return { ok: true };
  }, { perm: 'purchases' });

  // دفعة للمورد (أو سماح) — تُوزَّع على الفاتورة المحددة أولاً ثم أقدم الفواتير غير المسددة
  r.post('/api/suppliers/:id/payments', (ctx) => createPayment(ctx, int(ctx.params.id), ctx.body), { perm: 'purchases' });

  // توزيع مصاريف (نقل/حوالة) على بضاعة الفاتورة
  r.post('/api/purchases/:id/landed', (ctx) => {
    const b = ctx.body;
    if (!b.no_cash && !int(b.box_id)) throw bad('اختر الصندوق الذي دُفع منه');
    if (!b.no_cash) needPurchaseBox(ctx, b.box_id);
    const inv = ctx.db.get('SELECT invoice_number FROM purchase_invoices WHERE id = ?', int(ctx.params.id));
    const res = allocateLanded(ctx.db, ctx, int(ctx.params.id), {
      amount: b.amount, currency: b.currency, rate: b.rate, basis: b.basis, category: ['TRANSPORT', 'REMITTANCE', 'OTHER'].includes(b.category) ? b.category : 'TRANSPORT',
      box_id: int(b.box_id), notes: str(b.notes) || null, no_cash: !!b.no_cash,
    });
    audit(ctx.db, ctx, 'purchase.landed', 'purchase', int(ctx.params.id), { invoice_number: inv && inv.invoice_number, amount: res.amount_iqd, basis: b.basis });
    return res;
  }, { perm: ['purchases', 'inventory.manage'] });

  r.get('/api/purchases/:id/landed', (ctx) => ({
    rows: ctx.db.all('SELECT l.*, u.full_name AS user_name FROM landed_allocations l LEFT JOIN users u ON u.id = l.user_id WHERE l.invoice_id = ? ORDER BY l.id', int(ctx.params.id)),
  }), { perm: ['purchases', 'inventory.manage'] });

  // طلبية مورد: الموردون الذين عندهم نواقص
  r.get('/api/purchases/shortage-suppliers', (ctx) => {
    const all = shortages(ctx.db, null);
    const map = new Map();
    for (const x of all) {
      const k = x.supplier_id || 0;
      if (!map.has(k)) map.set(k, { supplier_id: k, items: 0, cartons: 0 });
      const m = map.get(k);
      m.items += 1; m.cartons += x.need;
    }
    const sups = ctx.db.all('SELECT id, name, code FROM suppliers');
    return {
      rows: [...map.values()].map((m) => ({ ...m, ...(sups.find((s) => s.id === m.supplier_id) || { name: 'بلا مورد', code: '' }) })).sort((a, b) => b.cartons - a.cartons),
    };
  }, { perm: 'purchases' });

  r.get('/api/purchases/supplier-order/:sid', (ctx) => ({ rows: shortages(ctx.db, int(ctx.params.sid)) }), { perm: 'purchases' });
};

module.exports.supplierBalance = supplierBalance;
module.exports.deleteSupplierPayment = deleteSupplierPayment;
module.exports.createSupplierPayment = createPayment;
module.exports.updateSupplierPayment = updateSupplierPayment;
module.exports.recalcInvoice = recalcInvoice;
