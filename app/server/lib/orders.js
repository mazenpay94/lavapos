// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// منطق أسطر الفواتير: الإنشاء، خصم المخزون وإعادته، الإلغاء
const crypto = require('crypto');
const { bad } = require('../http');
const {
  int, str, normPhone, getSetting, nowLocal,
} = require('./util');
const stock = require('./stock');
const { lineOf, money } = require('./fx');

const OPEN_STATUSES = ['PENDING', 'CREATED', 'DELAYED'];

function primaryWarehouse(db) {
  const id = int(getSetting(db, 'default_warehouse_id')) || db.val('SELECT id FROM warehouses WHERE is_default = 1 AND active = 1 ORDER BY id LIMIT 1')
    || db.val('SELECT id FROM warehouses WHERE active = 1 ORDER BY id LIMIT 1');
  if (!id) throw bad('لا يوجد مخزن فعّال');
  return id;
}

function nextOrderCode(db) {
  db.run('UPDATE order_seq SET last_code = last_code + 1 WHERE id = 1');
  return db.val('SELECT last_code FROM order_seq WHERE id = 1');
}

function event(db, orderId, type, from, to, userId, details) {
  db.run('INSERT INTO order_events (order_id, type, from_status, to_status, user_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    orderId, type, from || null, to || null, userId || null, details ? JSON.stringify(details) : null);
}

function isMosul(province) {
  return /نينو|موصل/.test(String(province || ''));
}

// أجرة التوصيل للطلب: توصيل خاص للمادة ⇐ أجرة الموصل ⇐ أجرة الشركة
function deliveryFee(db, product, province, carrier) {
  if (product.has_custom_delivery) return int(product.delivery_cost_iqd);
  if (isMosul(province) && getSetting(db, 'fee_mosul', '') !== '') return int(getSetting(db, 'fee_mosul'));
  if (carrier === 'PRIME') return int(getSetting(db, 'fee_prime', '5000'));
  if (carrier === 'ALBARQ') return int(getSetting(db, 'fee_albarq', '4500'));
  return 0;
}

// الزبون: بحث بالهاتف أو إنشاء/تحديث
function upsertCustomer(db, c, channel = 'online') {
  const phone = normPhone(c.phone);
  if (!phone) throw bad('رقم الهاتف مطلوب');
  const phone2 = normPhone(c.phone2) || null;
  let row = db.get('SELECT * FROM customers WHERE phone = ?', phone);
  if (!row && c.id) row = db.get('SELECT * FROM customers WHERE id = ?', int(c.id));
  const data = {
    name: str(c.name) || (row && row.name) || '',
    phone,
    phone2: phone2 || (row && row.phone2) || null,
    province: str(c.province) || (row && row.province) || null,
    city: str(c.city) || (row && row.city) || null,
    address: str(c.address) || (row && row.address) || null,
    notes: c.notes !== undefined ? (str(c.notes) || null) : (row && row.notes) || null,
  };
  if (row) {
    db.run('UPDATE customers SET name = ?, phone = ?, phone2 = ?, province = ?, city = ?, address = ?, notes = ?, is_archived = 0 WHERE id = ?',
      data.name, data.phone, data.phone2, data.province, data.city, data.address, data.notes, row.id);
    return { id: row.id, ...data };
  }
  const { id } = db.run('INSERT INTO customers (name, phone, phone2, province, city, address, notes, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    data.name, data.phone, data.phone2, data.province, data.city, data.address, data.notes, channel);
  return { id, ...data };
}

function piecesOf(o) {
  return o.is_piece_sale ? o.total_pieces : o.qty * o.pack_size;
}

// خصم المخزون للطلب (عند الإنشاء أو الإرجاع للمعالجة) ⇒ الكلفة
function deductStock(db, o, userId, type = 'SALE') {
  const r = stock.stockOut(db, {
    product_id: o.product_id,
    warehouse_id: o.warehouse_id,
    unit: o.is_piece_sale ? 'piece' : 'carton',
    qty: o.is_piece_sale ? o.total_pieces : o.qty,
    type,
    ref_type: 'order',
    ref_id: o.id,
    user_id: userId,
    notes: `فاتورة ${o.order_code}`,
    allowNegative: true, // البيع بالسالب مسموح للطلبات (الشراء اللاحق يغطّيه)
  });
  db.run('UPDATE orders SET cost_iqd = ? WHERE id = ?', Math.round(r.cost * 100) / 100, o.id);
  return r.cost;
}

// إرجاع مخزون الطلب (إلغاء أو راجع) بنفس كلفته
function restoreStock(db, o, userId, type) {
  const pieces = piecesOf(o);
  stock.stockIn(db, {
    product_id: o.product_id,
    warehouse_id: o.warehouse_id,
    unit: o.is_piece_sale ? 'piece' : 'carton',
    qty: o.is_piece_sale ? o.total_pieces : o.qty,
    piece_cost: pieces ? (Number(o.cost_iqd) || 0) / pieces : 0,
    type,
    ref_type: 'order',
    ref_id: o.id,
    user_id: userId,
    notes: `فاتورة ${o.order_code}`,
  });
}

/**
 * إنشاء طلبات من سلة: كل كارتون طلب مستقل، وصف القطع طلب واحد.
 * rows: [{product_id, unit: 'carton'|'piece', qty, price (سعر الكارتون أو القطعة), discount, pack_size, internal_note, product_info}]
 */
function createOrders(db, ctx, input) {
  const channel = input.channel === 'offline' ? 'offline' : 'online';
  const rows = Array.isArray(input.rows) ? input.rows : [];
  if (!rows.length) throw bad('أضف مادة واحدة على الأقل');
  // شركة التوصيل تُحدَّد من الإعدادات فقط (لا من الطلب)
  const carrier = channel === 'offline' ? 'NONE' : getSetting(db, 'default_carrier', 'ALBARQ');
  const userId = ctx.user ? ctx.user.id : null;
  return db.tx(() => {
    const cust = upsertCustomer(db, input.customer || {}, channel);
    if (channel === 'online') {
      if (!cust.province) throw bad('المحافظة مطلوبة');
      if (!cust.city && !cust.address) throw bad('المنطقة أو العنوان مطلوب');
    }
    const cartId = crypto.randomBytes(8).toString('hex');
    const status = channel === 'offline' ? 'ARRIVED' : (OPEN_STATUSES.includes(input.status) ? input.status : 'PENDING');
    const created = [];
    let advanceLeft = Math.max(0, int(input.advance_iqd));
    const globalDiscount = Math.max(0, int(input.global_discount_iqd));
    const units = [];
    for (const r of rows) {
      const p = stock.product(db, int(r.product_id));
      if (p.is_archived) throw bad(`المادة ${p.name} مؤرشفة`);
      const pack = Math.max(1, int(r.pack_size) || p.pack_size);
      const isPiece = r.unit === 'piece';
      const qty = Math.max(1, int(r.qty, 1));
      const price = int(r.price);
      const discount = Math.max(0, int(r.discount));
      const warehouseId = int(r.warehouse_id) || int(input.warehouse_id) || primaryWarehouse(db);
      if (isPiece) {
        units.push({
          p, pack, isPiece, qty: 0, pieces: qty, price, discount, warehouseId, r,
        });
      } else {
        // كل كارتون طلب مستقل (للتوصيل)؛ نقطة البيع: سطر واحد بالكمية
        const n = channel === 'offline' ? 1 : qty;
        for (let i = 0; i < n; i += 1) {
          units.push({
            p, pack, isPiece, qty: channel === 'offline' ? qty : 1, pieces: 0, price, discount, warehouseId, r,
          });
        }
      }
    }
    const perLineGlobal = units.length ? Math.floor(globalDiscount / units.length) : 0;
    for (const u of units) {
      const { p } = u;
      // سعر الكارتون المرجعي (القطعة: السعر × التعبئة)
      const cartonPrice = u.isPiece ? u.price * u.pack : u.price;
      const subtotal = u.isPiece ? u.price * u.pieces : u.price * u.qty;
      let discount = (u.isPiece ? u.discount : u.discount * u.qty) + perLineGlobal;
      let advance = 0;
      if (advanceLeft > 0) {
        advance = Math.min(advanceLeft, Math.max(0, subtotal - discount));
        advanceLeft -= advance;
      }
      const total = subtotal - discount - advance;
      if (total < 0) throw bad(`المبلغ سالب للمادة ${p.name}`);
      discount = Math.max(0, discount);
      // MK إن كان بالمخزن رصيد قبل هذا الطلب، وإلا كود المورد
      const bal = db.get('SELECT cartons, loose_pieces FROM stock_balance WHERE product_id = ? AND warehouse_id = ?', p.id, u.warehouseId) || { cartons: 0, loose_pieces: 0 };
      const supplierCode = p.supplier_id ? db.val('SELECT code FROM suppliers WHERE id = ?', p.supplier_id) : null;
      const inStock = u.isPiece ? (bal.cartons * u.pack + bal.loose_pieces) >= u.pieces : bal.cartons > 0;
      const prefix = inStock ? getSetting(db, 'in_stock_prefix', 'MK') : (supplierCode || '؟');
      const code = nextOrderCode(db);
      const fee = channel === 'online' ? deliveryFee(db, p, cust.province, carrier) : 0;
      const { id } = db.run(`INSERT INTO orders (order_code, cart_id, channel, status, customer_id, cust_name, phone, phone2, province, city, address,
          warehouse_id, carrier, product_id, sku, product_name, supplier_code, order_prefix, is_piece_sale, qty, total_pieces, pack_size,
          unit_price_iqd, subtotal_iqd, discount_iqd, advance_iqd, total_iqd, delivery_fee_iqd, internal_note, product_info, payment_type,
          arrived_at, created_by, replacement_product_name, replacement_product_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?, ?,?,?,?)`,
      code, cartId, channel, status, cust.id, cust.name, cust.phone, cust.phone2, cust.province, cust.city, cust.address,
      u.warehouseId, carrier, p.id, p.sku, p.name, supplierCode, prefix, u.isPiece ? 1 : 0, u.qty, u.pieces, u.pack,
      cartonPrice, subtotal, discount, advance, total, fee, str(u.r.internal_note) || null, str(u.r.product_info) || null,
      channel === 'offline' ? (input.payment_type === 'CREDIT' ? 'CREDIT' : 'CASH') : null,
      status === 'ARRIVED' ? nowLocal() : null, userId, str(u.r.replacement_product_name) || null, int(u.r.replacement_product_id) || null);
      const o = db.get('SELECT * FROM orders WHERE id = ?', id);
      deductStock(db, o, userId, channel === 'offline' ? 'POS' : 'SALE');
      event(db, id, 'CREATE', null, status, userId, { cart_id: cartId });
      created.push(id);
    }
    // العربون يدخل الصندوق
    const advanceTotal = Math.max(0, int(input.advance_iqd)) - advanceLeft;
    if (advanceTotal > 0) {
      const boxId = int(input.advance_box_id) || int(getSetting(db, 'default_box_id')) || db.val('SELECT id FROM cash_boxes WHERE is_default = 1 ORDER BY id LIMIT 1');
      db.run("INSERT INTO cash_tx (box_id, currency, amount, type, ref_type, ref_id, notes, user_id) VALUES (?, 'IQD', ?, 'ADVANCE', 'cart', NULL, ?, ?)",
        boxId, advanceTotal, `عربون — ${cust.name || cust.phone}`, userId);
    }
    return { ids: created, cart_id: cartId, customer_id: cust.id };
  });
}

// إلغاء أسطر من فاتورة (حذف مادة أو حذف الفاتورة): يعود مخزونها بنفس كلفته
function cancelLines(db, ctx, ids, note) {
  const userId = ctx.user ? ctx.user.id : null;
  db.tx(() => {
    for (const id of ids) {
      const o = db.get("SELECT * FROM orders WHERE id = ? AND status <> 'CANCELLED'", int(id));
      if (!o) continue;
      restoreStock(db, o, userId, 'CANCEL');
      db.run("UPDATE orders SET status = 'CANCELLED', cancelled_at = datetime('now','localtime'), arrived_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?", o.id);
      event(db, o.id, 'STATUS_CHANGE', o.status, 'CANCELLED', userId, note ? { note } : null);
      db.run('INSERT INTO notifications (type, title, body, ref_type, ref_id, by_user) VALUES (?, ?, ?, ?, ?, ?)',
        'CANCEL', `إلغاء من الفاتورة ${o.order_code}`,
        `${o.product_name} — ${o.cust_name || o.phone || ''} — ${money(lineOf(o).total, o.currency)}`, 'order', o.id, userId);
    }
  });
}

module.exports = {
  primaryWarehouse, upsertCustomer, createOrders, cancelLines, event, piecesOf, deductStock, restoreStock,
};
