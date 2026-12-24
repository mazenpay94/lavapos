// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// المنتجات — مثل صفحة البرنامج الحالي:
// القائمة الكاملة بحقولها المحسوبة (الكلفة الحية بسعر الصرف الحالي، الرصيد + الوارد بالطريق، آخر بيع، آخر تفعيل)،
// البطاقة بتسعيرها، الكود التالي (يملأ الفجوات، والرقم هو هوية الكود)، سجل التغييرات، الأرشفة (يتحرر الكود ويصير #الرقم)،
// الأرشفة التلقائية للمنتجات الميتة، إحصائيات المادة، دفعات FIFO، والاستيراد من إكسل.
const { bad, notFound, forbidden } = require('../http');
const {
  int, num, str, bool, ceil500, getSetting, audit, paging, arNorm,
} = require('../lib/util');
const { can } = require('../auth');
const { r3 } = require('../lib/fx');

let XLSX = null;
function xlsx() {
  // eslint-disable-next-line global-require
  if (!XLSX) XLSX = require('../vendor/xlsx.full.min.js');
  return XLSX;
}

// حروف الأكواد (بلا I وL وO) — نفس مولّد البرنامج الحالي
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const SKU_RE = /^([A-Z])(\d+)$/;
const SKU_GAP_FLOOR = 1000;

// كلفة الكارتون = كلفة القطعة × التعبئة (× سعر الصرف للدولار) + المصاريف التقديرية + الفعلية
function cartonCost(p, usdRate) {
  const pack = Math.max(1, int(p.pack_size, 1));
  const unit = num(p.unit_cost);
  const rate = p.unit_cost_currency === 'USD' ? (num(p.usd_rate_snapshot) || usdRate || 1500) : 1;
  return Math.round(unit * pack * rate + int(p.expenses_iqd) + int(p.actual_expenses_iqd));
}

function suggestedPrice(db, cost) {
  const pct = num(getSetting(db, 'price_markup_pct', '7'));
  const base = num(getSetting(db, 'price_markup_base', '10000'));
  return ceil500((cost + base) * (1 + pct / 100));
}

const usdRate = (db) => num(getSetting(db, 'usd_rate', '1500')) || 1500;

// الكلفة الحية: الدولار بسعر الصرف الحالي (لا المحفوظ)، والمنتج القديم بلا كلفة قطعة يرجع كلفته المخزّنة
function liveCost(p, rate) {
  const pack = Math.max(1, int(p.pack_size, 1));
  const unit = num(p.unit_cost);
  const stored = num(p.cost_iqd);
  if (!unit && stored > 0) return stored;
  const base = p.unit_cost_currency === 'USD'
    ? Math.round(unit * pack * rate * 10000) / 10000
    : Math.round(unit * pack * 10000) / 10000;
  const c = base + int(p.expenses_iqd) + int(p.actual_expenses_iqd);
  if (!c && stored > 0) return stored;
  return c;
}

const FIELDS = ['sku', 'alt_code', 'name', 'supplier_id', 'pack_size', 'sell_unit', 'unit_cost', 'unit_cost_currency', 'usd_rate_snapshot',
  'expenses_iqd', 'actual_expenses_iqd', 'delivery_cost_iqd', 'has_custom_delivery', 'cost_iqd', 'sell_price_iqd', 'unit_price_iqd', 'sell_price_usd', 'unit_price_usd',
  'discount_iqd', 'forced_discount', 'min_stock', 'auto_disable_at_zero', 'exclude_negative_orders', 'is_active', 'notes'];

function clean(db, b, cur = {}) {
  const p = { ...cur };
  for (const f of FIELDS) if (b[f] !== undefined) p[f] = b[f];
  p.sku = str(p.sku).toUpperCase();
  p.name = str(p.name);
  p.alt_code = str(p.alt_code) || null;
  p.supplier_id = int(p.supplier_id) || null;
  p.pack_size = Math.max(1, int(p.pack_size, 1));
  p.sell_unit = p.sell_unit === 'piece' ? 'piece' : 'carton';
  p.unit_cost = num(p.unit_cost);
  p.unit_cost_currency = p.unit_cost_currency === 'USD' ? 'USD' : 'IQD';
  // حفظ البطاقة بالدولار يأخذ سعر الصرف الحالي (مثل البرنامج الحالي)، والتعديل الجزئي يُبقي المحفوظ
  if (p.unit_cost_currency === 'USD') {
    p.usd_rate_snapshot = b.unit_cost_currency === 'USD' ? usdRate(db) : (num(p.usd_rate_snapshot) || usdRate(db));
  } else p.usd_rate_snapshot = null;
  ['expenses_iqd', 'actual_expenses_iqd', 'delivery_cost_iqd', 'discount_iqd', 'min_stock', 'sell_price_iqd', 'unit_price_iqd', 'cost_iqd'].forEach((k) => { p[k] = int(p[k]); });
  ['has_custom_delivery', 'forced_discount', 'auto_disable_at_zero', 'exclude_negative_orders'].forEach((k) => { p[k] = bool(p[k]); });
  // سعر البيع بالدولار اختياري: الفارغ يُحسب من سعر الدينار ÷ سعر الصرف وقت البيع
  ['sell_price_usd', 'unit_price_usd'].forEach((k) => { p[k] = num(p[k]) > 0 ? r3(num(p[k])) : null; });
  if (p.pack_size === 1) p.unit_price_usd = p.sell_price_usd;
  p.is_active = p.is_active === undefined ? 1 : bool(p.is_active);
  p.notes = str(p.notes) || null;
  if (!p.sku) throw bad('يرجى إدخال كود المنتج');
  if (!p.name) throw bad('يرجى إدخال اسم المنتج');
  // الكلفة تُحسب من كلفة القطعة إن وُجدت، وإلا تبقى كما أُدخلت
  if (p.unit_cost > 0) p.cost_iqd = cartonCost(p, usdRate(db));
  // سعر القطعة مستقل عن سعر الكارتون: يُشتق منه فقط ما دام لم يُسعَّر وحده (أو كانت التعبئة 1)
  if (p.pack_size === 1) p.unit_price_iqd = p.sell_price_iqd || p.unit_price_iqd;
  if (p.pack_size === 1 && !p.sell_price_iqd) p.sell_price_iqd = p.unit_price_iqd;
  if (p.pack_size > 1 && b.unit_price_iqd === undefined) {
    const wasAuto = !int(cur.unit_price_iqd) || int(cur.unit_price_iqd) === Math.round(int(cur.sell_price_iqd) / Math.max(1, int(cur.pack_size, 1)));
    if (p.sell_price_iqd > 0 && wasAuto) p.unit_price_iqd = Math.round(p.sell_price_iqd / p.pack_size);
  }
  return p;
}

// ===== الحقول المحسوبة =====
function hasCol(db, table, col) {
  try { return db.all(`PRAGMA table_info(${table})`).some((c) => c.name === col); } catch (_) { return false; }
}
// الوارد بالطريق: كراتين فواتير شراء مؤكدة لم تُستلم بعد
function transitSql(db) {
  const alive = hasCol(db, 'purchase_invoices', 'is_deleted') ? ' AND COALESCE(i.is_deleted,0) = 0' : '';
  return `SELECT it.product_id, SUM(CASE WHEN it.is_pieces = 1 THEN 0 ELSE it.qty - it.qty_received END) AS transit
    FROM purchase_invoice_items it JOIN purchase_invoices i ON i.id = it.invoice_id
    WHERE i.status = 'CONFIRMED'${alive} AND it.qty > it.qty_received GROUP BY it.product_id`;
}
function transitOk(db) {
  try { db.all(`${transitSql(db)} LIMIT 1`); return true; } catch (_) { return false; }
}
function stockState(db, id) {
  const b = db.get('SELECT COALESCE(SUM(cartons),0) c, COALESCE(SUM(loose_pieces),0) l FROM stock_balance WHERE product_id = ?', id);
  let t = 0;
  if (transitOk(db)) t = db.val(`SELECT COALESCE(SUM(transit),0) FROM (${transitSql(db)}) WHERE product_id = ?`, id) || 0;
  return { cartons: b.c, loose: b.l, transit: t };
}

// القائمة المختصرة (للبحث والطلبات ونقطة البيع) — بلا تغيير عن السابق
function listSql(where) {
  return `SELECT p.*, s.name AS supplier_name, s.code AS supplier_code,
            COALESCE(b.cartons,0) AS stock_cartons, COALESCE(b.loose,0) AS stock_loose
          FROM products p
          LEFT JOIN suppliers s ON s.id = p.supplier_id
          LEFT JOIN (SELECT product_id, SUM(cartons) cartons, SUM(loose_pieces) loose FROM stock_balance GROUP BY product_id) b ON b.product_id = p.id
          ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
}

// قائمة صفحة المنتجات الكاملة: الرصيد (كراتين + قطع مفتوحة + هل بأي مخزن كراتين) والوارد بالطريق وآخر بيع وآخر تفعيل
function fullListSql(db, where) {
  const t = transitOk(db);
  return `SELECT p.*, s.name AS supplier_name, s.code AS supplier_code,
      COALESCE(b.cartons,0) AS stock_cartons, COALESCE(b.loose,0) AS stock_loose,
      COALESCE(b.cartons,0) AS stock_balance, COALESCE(b.loose,0) AS open_pieces, COALESCE(b.pos,0) AS has_carton_stock,
      ${t ? 'COALESCE(t.transit,0)' : '0'} AS pending_audit_qty,
      ls.last_sold_at, act.last_activation_at
    FROM products p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN (SELECT product_id, SUM(cartons) cartons, SUM(loose_pieces) loose, MAX(CASE WHEN cartons > 0 THEN 1 ELSE 0 END) pos
               FROM stock_balance GROUP BY product_id) b ON b.product_id = p.id
    ${t ? `LEFT JOIN (${transitSql(db)}) t ON t.product_id = p.id` : ''}
    LEFT JOIN (SELECT product_id, MAX(created_at) last_sold_at FROM orders WHERE status NOT IN ('CANCELLED','RETURNED') GROUP BY product_id) ls ON ls.product_id = p.id
    LEFT JOIN (SELECT product_id, MAX(created_at) last_activation_at FROM product_change_log WHERE field = 'is_active' AND new_value = 'true' GROUP BY product_id) act ON act.product_id = p.id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
}

const canCost = (ctx) => can(ctx, 'orders.costs') || can(ctx, 'products.edit');
function hideCost(ctx, rows) {
  if (canCost(ctx)) return rows;
  return rows.map((r) => ({
    ...r, cost_iqd: null, cost_iqd_live: null, unit_cost: null, expenses_iqd: null, actual_expenses_iqd: null,
  }));
}
function decorate(db, rows) {
  const rate = usdRate(db);
  rows.forEach((r) => { r.cost_iqd_live = liveCost(r, rate); r.current_usd_rate = rate; });
  return rows;
}
function fullRow(ctx, id) {
  const r = ctx.db.get(fullListSql(ctx.db, ['p.id = ?']), id);
  return r ? hideCost(ctx, decorate(ctx.db, [r]))[0] : null;
}

// ===== سجل التغييرات =====
const TRACKED = ['is_active', 'is_archived', 'auto_disable_at_zero', 'sell_price_iqd', 'unit_price_iqd', 'sell_price_usd', 'unit_price_usd', 'pack_size', 'alt_code'];
const TRACKED_BOOL = new Set(['is_active', 'is_archived', 'auto_disable_at_zero']);
function logChanges(db, id, oldRow, newRow, userId) {
  for (const f of TRACKED) {
    let o;
    let n;
    let changed;
    if (TRACKED_BOOL.has(f)) {
      o = oldRow[f] ? 'true' : 'false';
      n = newRow[f] ? 'true' : 'false';
      changed = o !== n;
    } else if (f === 'alt_code') {
      o = oldRow[f] || null;
      n = newRow[f] || null;
      changed = (o || '') !== (n || '');
    } else {
      o = oldRow[f] === null || oldRow[f] === undefined ? null : String(Number(oldRow[f]));
      n = newRow[f] === null || newRow[f] === undefined ? null : String(Number(newRow[f]));
      changed = Number(oldRow[f] || 0) !== Number(newRow[f] || 0);
    }
    if (changed) db.run('INSERT INTO product_change_log (product_id, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?)', id, f, o, n, userId || null);
  }
}

// ===== الأكواد: الرقم هو الهوية (A1200 وB1200 كود واحد)، والتوليد يملأ أوطى فجوة ≥1000 =====
function skuNumbers(db) {
  const used = new Map();
  for (const r of db.all('SELECT sku, archived_sku FROM products')) {
    for (const s of [r.sku, r.archived_sku]) {
      const m = SKU_RE.exec(s || '');
      if (m) used.set(Number(m[2]), m[1]);
    }
  }
  return used;
}
const nextLetter = (l) => LETTERS[(LETTERS.indexOf(l) + 1) % LETTERS.length];
function nextSkuInfo(used) {
  if (!used.size) return { sku: 'A1000', frontier: 'A1000' };
  let max = -1;
  let maxLetter = 'A';
  for (const [n, l] of used) if (n > max || (n === max && l > maxLetter)) { max = n; maxLetter = l; }
  const frontier = `${nextLetter(maxLetter)}${max + 1}`;
  for (let n = SKU_GAP_FLOOR; n <= max; n += 1) {
    if (!used.has(n)) {
      const prev = used.get(n - 1);
      const letter = prev && LETTERS.includes(prev) ? nextLetter(prev) : LETTERS[n % LETTERS.length];
      return { sku: `${letter}${n}`, frontier };
    }
  }
  return { sku: frontier, frontier };
}
function skuNumberTaken(db, sku, excludeId) {
  const m = SKU_RE.exec(sku || '');
  if (!m) return null;
  const n = Number(m[2]);
  for (const r of db.all('SELECT id, sku, archived_sku FROM products WHERE id <> ?', excludeId || 0)) {
    for (const s of [r.sku, r.archived_sku]) {
      const mm = SKU_RE.exec(s || '');
      if (mm && Number(mm[2]) === n && s !== sku) return s;
    }
  }
  return null;
}
function assertSkuFree(db, sku, excludeId) {
  if (db.get('SELECT id FROM products WHERE sku = ? AND id <> ?', sku, excludeId || 0)) throw bad(`الرمز ${sku} مستعمل لمنتج آخر`);
  const t = skuNumberTaken(db, sku, excludeId);
  if (t) throw bad(`الرقم ${SKU_RE.exec(sku)[2]} مأخوذ للكود ${t} — الرقم هو الهوية والحرف لا يفرّق. اختر رقماً آخر`);
}

// ===== الأرشفة: تُطفئ المنتج وتحرّر كوده (يصير #الرقم والأصلي بـarchived_sku)؛ فكّها يرجعه «متوقفاً» وبكوده إن بقي فاضياً =====
function setArchived(db, ctx, id, on) {
  const cur = db.get('SELECT * FROM products WHERE id = ?', id);
  if (!cur) throw notFound('المنتج غير موجود');
  if (Boolean(cur.is_archived) === on) return cur;
  if (on) {
    db.run("UPDATE products SET is_archived = 1, is_active = 0, archived_sku = sku, sku = '#' || id, updated_at = datetime('now','localtime') WHERE id = ?", id);
  } else {
    const old = cur.archived_sku || (String(cur.sku).includes('~') ? String(cur.sku).split('~')[0] : null);
    let sku = String(cur.sku).startsWith('#') ? cur.sku : `#${id}`;
    let archived = old;
    if (old && !db.get('SELECT id FROM products WHERE sku = ? AND id <> ?', old, id) && !skuNumberTaken(db, old, id)) {
      sku = old;
      archived = null;
    }
    db.run("UPDATE products SET is_archived = 0, sku = ?, archived_sku = ?, updated_at = datetime('now','localtime') WHERE id = ?", sku, archived, id);
  }
  const row = db.get('SELECT * FROM products WHERE id = ?', id);
  logChanges(db, id, cur, row, ctx.user.id);
  audit(db, ctx, on ? 'product.archive' : 'product.unarchive', 'product', id, { sku: on ? cur.sku : row.sku, archived_sku: row.archived_sku });
  return row;
}

// تفعيل/إطفاء (المؤرشف لا يُفعَّل قبل فكّ أرشفته)
function setActive(db, ctx, id, on) {
  const cur = db.get('SELECT * FROM products WHERE id = ?', id);
  if (!cur) throw notFound('المنتج غير موجود');
  if (on && cur.is_archived) throw bad('المنتج مؤرشف — فكّ الأرشفة أولاً ثم فعّله');
  db.run("UPDATE products SET is_active = ?, updated_at = datetime('now','localtime') WHERE id = ?", on ? 1 : 0, id);
  const row = db.get('SELECT * FROM products WHERE id = ?', id);
  logChanges(db, id, cur, row, ctx.user.id);
  if (Boolean(cur.is_active) !== on) audit(db, ctx, on ? 'product.activate' : 'product.deactivate', 'product', id);
  return row;
}

// حصة مصاريف النقل/الحوالة للقطعة من فاتورة شراء (نفس أوزان التوزيع: بالكراتين أو بالقيمة)
function landedPerPiece(db, invoiceId, productId) {
  const inv = db.get('SELECT id, usd_rate FROM purchase_invoices WHERE id = ?', invoiceId);
  if (!inv) return 0;
  const allocs = db.all('SELECT amount_iqd, basis FROM landed_allocations WHERE invoice_id = ?', invoiceId);
  if (!allocs.length) return 0;
  const items = db.all('SELECT product_id, qty_received, pack_size, is_pieces, unit_cost, currency FROM purchase_invoice_items WHERE invoice_id = ? AND qty_received > 0', invoiceId);
  let perPiece = 0;
  for (const a of allocs) {
    const w = items.map((it) => {
      const cartons = it.is_pieces ? it.qty_received / Math.max(1, it.pack_size) : it.qty_received;
      if (a.basis !== 'VALUE') return cartons;
      const r = it.currency === 'USD' ? inv.usd_rate : 1;
      return (it.is_pieces ? it.qty_received : it.qty_received * it.pack_size) * it.unit_cost * r;
    });
    const W = w.reduce((s, x) => s + x, 0);
    if (W <= 0) continue;
    items.forEach((it, i) => {
      if (it.product_id !== productId) return;
      const pieces = it.is_pieces ? it.qty_received : it.qty_received * it.pack_size;
      if (pieces > 0) perPiece += ((a.amount_iqd * w[i]) / W) / pieces;
    });
  }
  return perPiece;
}

module.exports = (r) => {
  r.get('/api/products', (ctx) => {
    const q = ctx.query;
    const isAdmin = can(ctx, 'admin');
    // صفحة المنتجات: كل المنتجات دفعة واحدة بحقولها المحسوبة (المؤرشف للأدمن فقط)
    if (q.all === '1') {
      const rows = ctx.db.all(`${fullListSql(ctx.db, isAdmin ? [] : ['p.is_archived = 0'])}
        ORDER BY p.is_archived ASC, p.is_active DESC, COALESCE(p.updated_at, p.created_at) DESC, p.id DESC`);
      decorate(ctx.db, rows);
      return {
        rows: hideCost(ctx, rows), total: rows.length, usd_rate: usdRate(ctx.db), can_cost: Boolean(canCost(ctx)),
      };
    }
    const where = [];
    const args = [];
    if (q.archived === '1' && isAdmin) where.push('p.is_archived = 1'); else where.push('p.is_archived = 0');
    if (q.active === '1') where.push('p.is_active = 1');
    if (q.active === '0') where.push('p.is_active = 0');
    if (q.supplier_id) { where.push('p.supplier_id = ?'); args.push(int(q.supplier_id)); }
    if (q.stock === 'zero') where.push('COALESCE(b.cartons,0) <= 0 AND COALESCE(b.loose,0) <= 0');
    if (q.stock === 'in') where.push('(COALESCE(b.cartons,0) > 0 OR COALESCE(b.loose,0) > 0)');
    if (q.search) {
      const s = `%${str(q.search)}%`;
      where.push('(p.sku LIKE ? OR p.name LIKE ? OR p.alt_code LIKE ?)');
      args.push(s, s, s);
    }
    const { limit, offset, page } = paging(q, 100, 1000);
    const total = ctx.db.val(`SELECT COUNT(*) FROM (${listSql(where)})`, ...args);
    const order = q.sort === 'name' ? 'p.name' : q.sort === 'stock' ? 'stock_cartons DESC' : 'p.id DESC';
    const rows = ctx.db.all(`${listSql(where)} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, limit, offset);
    return {
      rows: hideCost(ctx, rows), total, page, limit,
    };
  }, { perm: ['products.view', 'orders.create', 'pos', 'purchases', 'inventory.view'] });

  // بحث سريع لإضافة مادة لطلب/فاتورة
  r.get('/api/products/search', (ctx) => {
    const q = str(ctx.query.q);
    if (!q) return { rows: [] };
    const exact = ctx.db.all(`${listSql(['p.is_archived = 0', '(p.sku = ? OR p.alt_code = ?)'])} LIMIT 5`, q, q);
    const like = `%${q}%`;
    const words = arNorm(q).split(/\s+/).filter(Boolean);
    const rows = ctx.db.all(`${listSql(['p.is_archived = 0', '(p.sku LIKE ? OR p.name LIKE ? OR p.alt_code LIKE ?)'])} ORDER BY p.is_active DESC, p.name LIMIT 40`, like, like, like);
    // مطابقة كلمات بلا ترتيب (اسم طويل)
    let more = [];
    if (rows.length < 10 && words.length > 1) {
      more = ctx.db.all(`${listSql(['p.is_archived = 0'])} ORDER BY p.is_active DESC LIMIT 5000`)
        .filter((p) => { const n = arNorm(`${p.name} ${p.sku}`); return words.every((w) => n.includes(w)); }).slice(0, 20);
    }
    const seen = new Set();
    const out = [...exact, ...rows, ...more].filter((p) => (seen.has(p.id) ? false : seen.add(p.id))).slice(0, 25);
    return { rows: hideCost(ctx, out) };
  });

  // الكود التالي: أوطى رقم متروك ≥1000 وإلا الجبهة (أعلى رقم + 1 بالحرف التالي)
  r.get('/api/products/next-sku', (ctx) => nextSkuInfo(skuNumbers(ctx.db)), { perm: 'products.edit' });

  // سجل التغييرات (تاب «سجل» للأدمن)
  r.get('/api/products/change-log', (ctx) => {
    const limit = Math.min(Math.max(int(ctx.query.limit, 50) || 50, 1), 200);
    const offset = Math.max(int(ctx.query.offset, 0) || 0, 0);
    const pid = int(ctx.query.product_id);
    const where = pid ? 'WHERE l.product_id = ?' : '';
    const args = pid ? [pid] : [];
    const total = ctx.db.val(`SELECT COUNT(*) FROM product_change_log l ${where}`, ...args);
    const rows = ctx.db.all(`SELECT l.*, p.name AS product_name, COALESCE(p.archived_sku, p.sku) AS product_sku,
        u.full_name AS changed_by_name, u.username AS changed_by_username
      FROM product_change_log l LEFT JOIN products p ON p.id = l.product_id LEFT JOIN users u ON u.id = l.changed_by
      ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    return { rows, total };
  }, { perm: 'admin' });

  // «أرشف تلقائي»: متوقف + بلا بيع منذ N أشهر + رصيد صفر أو أقل — معاينة فقط
  r.get('/api/products/archive-candidates', (ctx) => {
    const months = Math.min(Math.max(int(ctx.query.months, 3) || 3, 1), 36);
    const rows = ctx.db.all(`SELECT p.id, p.sku, p.name, p.cost_iqd, p.sell_price_iqd, s.name AS supplier_name, ls.last_sold_at,
        COALESCE(sb.bal,0) AS stock_balance, CASE WHEN ls.last_sold_at IS NULL THEN 1 ELSE 0 END AS never_sold
      FROM products p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      LEFT JOIN (SELECT product_id, MAX(created_at) last_sold_at FROM orders WHERE status NOT IN ('CANCELLED','RETURNED') GROUP BY product_id) ls ON ls.product_id = p.id
      LEFT JOIN (SELECT product_id, SUM(cartons) bal FROM stock_balance GROUP BY product_id) sb ON sb.product_id = p.id
      WHERE p.is_active = 0 AND p.is_archived = 0 AND COALESCE(sb.bal,0) <= 0
        AND (ls.last_sold_at IS NULL OR ls.last_sold_at < datetime('now','localtime', ?))
      ORDER BY ls.last_sold_at ASC, p.id ASC`, `-${months} months`);
    return { months, rows: rows.map((x) => ({ ...x, never_sold: Boolean(x.never_sold) })) };
  }, { perm: 'admin' });

  // أرشفة دفعة: نفس الأرشفة المفردة لكل منتج، والفاشل يُرجَع باسمه
  r.post('/api/products/bulk-archive', (ctx) => {
    const ids = (Array.isArray(ctx.body.ids) ? ctx.body.ids : []).map((x) => int(x)).filter((x) => x > 0).slice(0, 2000);
    if (!ids.length) throw bad('قائمة المنتجات غير صالحة');
    const archived = [];
    const failed = [];
    for (const id of ids) {
      try {
        const row = ctx.db.tx(() => setArchived(ctx.db, ctx, id, true));
        archived.push({ id, freed_sku: row.archived_sku || null });
      } catch (e) {
        failed.push({ id, message: e.message || 'خطأ غير معروف' });
      }
    }
    return { archived_count: archived.length, archived, failed };
  }, { perm: 'admin' });

  // استيراد إكسل: العمود A الاسم، B التعبئة، C كلفة القطعة (بالعملة المختارة)، D سعر بيع الكارتون، E سعر بيع القطعة (اختياري)، F الكود البديل/الباركود (اختياري) — بأكواد متسلسلة
  r.post('/api/products/import-excel', (ctx) => {
    const buf = ctx.rawBody;
    if (!buf || !buf.length) throw bad('لم يتم رفع ملف');
    const currency = ctx.query.currency === 'USD' ? 'USD' : 'IQD';
    const rate = currency === 'USD' ? usdRate(ctx.db) : 1;
    let wb;
    try { wb = xlsx().read(buf, { type: 'buffer' }); } catch (_) { throw bad('الملف ليس ملف إكسل صالحاً'); }
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) throw bad('الملف فارغ');
    const aoa = xlsx().utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    const rows = aoa.slice(1).map((x) => ({
      name: str(x[0]), pack: Math.max(1, int(x[1], 1) || 1), unit: num(x[2]), sell: int(x[3]), piece: int(x[4]), alt: str(x[5]),
    })).filter((x) => x.name);
    if (!rows.length) throw bad('لا توجد بيانات في الملف');
    const used = skuNumbers(ctx.db);
    const created = [];
    const errors = [];
    rows.forEach((x, i) => {
      const { sku } = nextSkuInfo(used);
      const m = SKU_RE.exec(sku);
      if (m) used.set(Number(m[2]), m[1]);
      try {
        ctx.db.tx(() => {
          const cost = Math.round(x.pack * x.unit * rate);
          if (!x.sell && x.piece) x.sell = x.piece * x.pack;
          const piece = x.pack > 1 && x.piece ? x.piece : Math.round(x.sell / x.pack);
          const { id } = ctx.db.run(`INSERT INTO products (sku, alt_code, name, pack_size, unit_cost, unit_cost_currency, usd_rate_snapshot, cost_iqd, sell_price_iqd, unit_price_iqd, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, sku, x.alt || null, x.name, x.pack, x.unit, currency, currency === 'USD' ? rate : null, cost, x.sell, piece);
          ctx.db.run('INSERT INTO product_price_history (product_id, user_id, new_cost, new_sell, new_unit, source) VALUES (?, ?, ?, ?, ?, ?)',
            id, ctx.user.id, cost, x.sell, piece, 'استيراد إكسل');
        });
        created.push({ sku, name: x.name });
      } catch (e) {
        errors.push({ row: i + 2, name: x.name, error: e.message || 'خطأ غير معروف' });
      }
    });
    audit(ctx.db, ctx, 'product.import_excel', 'product', null, { total: rows.length, created: created.length, currency });
    return {
      total: rows.length, created: created.length, errors, products: created,
    };
  }, { perm: 'products.edit' });

  // إحصائيات المادة: المباع والمشترى والراجع، المبيعات والربح والخسارة، المخزون، والبيع حسب المحافظة
  r.get('/api/products/:id/stats', (ctx) => {
    const id = int(ctx.params.id);
    if (!ctx.db.get('SELECT id FROM products WHERE id = ?', id)) throw notFound();
    const LIVE = "status NOT IN ('CANCELLED','RETURNED')";
    const PROFIT = "(total_iqd - cost_iqd - CASE WHEN channel = 'online' THEN delivery_fee_iqd ELSE 0 END)";
    const s = ctx.db.get(`SELECT
        COALESCE(SUM(CASE WHEN ${LIVE} AND is_piece_sale = 0 THEN qty ELSE 0 END),0) AS sold_qty,
        COALESCE(SUM(CASE WHEN ${LIVE} AND is_piece_sale = 1 THEN total_pieces ELSE 0 END),0) AS sold_pieces,
        COALESCE(SUM(CASE WHEN ${LIVE} THEN total_iqd ELSE 0 END),0) AS total_revenue,
        COALESCE(SUM(CASE WHEN ${LIVE} THEN ${PROFIT} ELSE 0 END),0) AS total_profit,
        COALESCE(-SUM(CASE WHEN ${LIVE} AND ${PROFIT} < 0 THEN ${PROFIT} ELSE 0 END),0) AS total_loss,
        COALESCE(SUM(CASE WHEN ${LIVE} AND ${PROFIT} < 0 THEN 1 ELSE 0 END),0) AS loss_lines
      FROM orders WHERE product_id = ?`, id);
    let purchased = 0;
    try {
      const alive = hasCol(ctx.db, 'purchase_invoices', 'is_deleted') ? ' AND COALESCE(i.is_deleted,0) = 0' : '';
      purchased = ctx.db.val(`SELECT COALESCE(SUM(CASE WHEN it.is_pieces = 1 THEN 0 ELSE it.qty END),0) FROM purchase_invoice_items it
        JOIN purchase_invoices i ON i.id = it.invoice_id WHERE it.product_id = ? AND i.status = 'CONFIRMED'${alive}`, id) || 0;
    } catch (_) { purchased = 0; }
    const stock = ctx.db.val('SELECT COALESCE(SUM(cartons),0) FROM stock_balance WHERE product_id = ?', id) || 0;
    return {
      sold_qty: s.sold_qty,
      total_revenue: Math.round(s.total_revenue),
      total_profit: Math.round(s.total_profit),
      total_loss: Math.round(s.total_loss),
      loss_lines: s.loss_lines,
      sold_pieces: s.sold_pieces,
      purchased_qty: purchased,
      current_stock: stock,
      current_loose: ctx.db.val('SELECT COALESCE(SUM(loose_pieces),0) FROM stock_balance WHERE product_id = ?', id) || 0,
    };
  }, { perm: ['orders.costs', 'products.edit'] });

  // دفعات FIFO المتبقية (بالكراتين): كلفة الكارتون الفعلية وحصة النقل/الحوالة منها
  r.get('/api/products/:id/fifo-batches', (ctx) => {
    const id = int(ctx.params.id);
    const p = ctx.db.get('SELECT id, pack_size FROM products WHERE id = ?', id);
    if (!p) throw notFound();
    const pack = Math.max(1, p.pack_size);
    const batches = ctx.db.all('SELECT id, warehouse_id, source_type, source_id, qty_left, piece_cost, received_at FROM inventory_batches WHERE product_id = ? AND qty_left > 0 ORDER BY id', id);
    const cache = new Map();
    return batches.map((b) => {
      let landed = 0;
      if (b.source_type === 'PURCHASE' && b.source_id) {
        if (!cache.has(b.source_id)) {
          let v = 0;
          try { v = landedPerPiece(ctx.db, b.source_id, id); } catch (_) { v = 0; }
          cache.set(b.source_id, v);
        }
        landed = cache.get(b.source_id);
      }
      return {
        id: b.id,
        warehouse_id: b.warehouse_id,
        received_at: b.received_at,
        qty_remaining: b.qty_left / pack,
        cost_price_iqd: Math.round(b.piece_cost * pack),
        cost_price_usd: null,
        landed_per_unit_iqd: Math.round(landed * pack),
      };
    });
  }, { perm: ['orders.costs', 'products.edit'] });

  r.get('/api/products/:id', (ctx) => {
    const p = ctx.db.get(listSql(['p.id = ?']), int(ctx.params.id));
    if (!p) throw notFound();
    if (p.is_archived && !can(ctx, 'admin')) throw notFound();
    const balances = ctx.db.all(`SELECT w.id warehouse_id, w.name, COALESCE(b.cartons,0) cartons, COALESCE(b.loose_pieces,0) loose_pieces
      FROM warehouses w LEFT JOIN stock_balance b ON b.warehouse_id = w.id AND b.product_id = ? WHERE w.active = 1 ORDER BY w.id`, p.id);
    const history = ctx.db.all(`SELECT h.*, u.full_name AS user_name FROM product_price_history h LEFT JOIN users u ON u.id = h.user_id
      WHERE h.product_id = ? ORDER BY h.id DESC LIMIT 50`, p.id);
    const reserved = require('../lib/stock').reservedPieces(ctx.db, p.id); // eslint-disable-line global-require
    return {
      product: hideCost(ctx, [p])[0], balances, history: can(ctx, 'products.edit') ? history : [], reserved_pieces: reserved, suggested_price: suggestedPrice(ctx.db, p.cost_iqd),
    };
  });

  r.post('/api/products/calc', (ctx) => {
    const p = clean(ctx.db, { ...ctx.body, sku: ctx.body.sku || 'X', name: ctx.body.name || 'X', sell_price_iqd: 0 });
    return { cost_iqd: p.cost_iqd, suggested_price: suggestedPrice(ctx.db, p.cost_iqd) };
  }, { perm: 'products.edit' });

  // إضافة منتج — sku_auto: الكود من زر التوليد، فإن أُخذ بالأثناء يُسند التالي تلقائياً بدل الفشل
  r.post('/api/products', (ctx) => {
    const b = ctx.body;
    const p = clean(ctx.db, b);
    let requested = null;
    const takenNow = Boolean(ctx.db.get('SELECT id FROM products WHERE sku = ?', p.sku)) || Boolean(skuNumberTaken(ctx.db, p.sku, 0));
    if (takenNow) {
      if (!b.sku_auto) assertSkuFree(ctx.db, p.sku, 0);
      requested = p.sku;
      p.sku = nextSkuInfo(skuNumbers(ctx.db)).sku;
    }
    const cols = FIELDS.filter((f) => p[f] !== undefined);
    const { id } = ctx.db.run(`INSERT INTO products (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => p[c]));
    ctx.db.run('INSERT INTO product_price_history (product_id, user_id, new_cost, new_sell, new_unit, source) VALUES (?, ?, ?, ?, ?, ?)',
      id, ctx.user.id, p.cost_iqd, p.sell_price_iqd, p.unit_price_iqd, 'إنشاء');
    audit(ctx.db, ctx, 'product.create', 'product', id, { sku: p.sku, name: p.name });
    return {
      id, sku: p.sku, sku_reassigned: Boolean(requested), requested_sku: requested, product: fullRow(ctx, id),
    };
  }, { perm: 'products.edit' });

  // تعديل (كامل أو جزئي): المورد من القائمة، التفعيل، الإطفاء التلقائي، الأرشفة وفكّها، والبطاقة كلها
  r.put('/api/products/:id', (ctx) => {
    const id = int(ctx.params.id);
    const cur = ctx.db.get('SELECT * FROM products WHERE id = ?', id);
    if (!cur) throw notFound();
    const b = { ...ctx.body };
    // الأرشفة/فكّها (للأدمن) — تتجاوز أي is_active قادم معها
    if (b.is_archived !== undefined && Boolean(bool(b.is_archived)) !== Boolean(cur.is_archived)) {
      if (!can(ctx, 'admin')) throw forbidden('الأرشفة للأدمن فقط');
      const row = ctx.db.tx(() => setArchived(ctx.db, ctx, id, Boolean(bool(b.is_archived))));
      return { ok: true, product: fullRow(ctx, id), archived_sku: row.archived_sku || null };
    }
    if (b.is_active !== undefined && bool(b.is_active) && cur.is_archived) throw bad('المنتج مؤرشف — فكّ الأرشفة أولاً ثم فعّله');
    const p = clean(ctx.db, b, cur);
    if (p.sku !== cur.sku) assertSkuFree(ctx.db, p.sku, id);
    // تأشير «الإطفاء التلقائي» على منتج رصيده (مع الوارد بالطريق) صفر أو أقل الآن ⇒ ينطفئ حالاً
    if (bool(b.auto_disable_at_zero) && !cur.auto_disable_at_zero) {
      const st = stockState(ctx.db, id);
      if (st.cartons + st.transit <= 0 && st.loose <= 0) p.is_active = 0;
    }
    ctx.db.tx(() => {
      ctx.db.run(`UPDATE products SET ${FIELDS.map((f) => `${f} = ?`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`, ...FIELDS.map((f) => p[f]), id);
      // كود جديد لمنتج غير مؤرشف ⇒ ما عاد للكود المؤرشف معنى
      if (p.sku !== cur.sku && !cur.is_archived && cur.archived_sku) ctx.db.run('UPDATE products SET archived_sku = NULL WHERE id = ?', id);
      if (cur.cost_iqd !== p.cost_iqd || cur.sell_price_iqd !== p.sell_price_iqd || cur.unit_price_iqd !== p.unit_price_iqd) {
        ctx.db.run(`INSERT INTO product_price_history (product_id, user_id, old_cost, new_cost, old_sell, new_sell, old_unit, new_unit, source)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, ctx.user.id, cur.cost_iqd, p.cost_iqd, cur.sell_price_iqd, p.sell_price_iqd, cur.unit_price_iqd, p.unit_price_iqd, 'تعديل');
      }
      const changed = {};
      FIELDS.forEach((f) => { if (String(cur[f] ?? '') !== String(p[f] ?? '')) changed[f] = [cur[f], p[f]]; });
      if (Object.keys(changed).length) audit(ctx.db, ctx, 'product.update', 'product', id, changed);
      logChanges(ctx.db, id, cur, ctx.db.get('SELECT * FROM products WHERE id = ?', id), ctx.user.id);
    });
    return { ok: true, product: fullRow(ctx, id) };
  }, { perm: 'products.edit' });

  r.post('/api/products/:id/active', (ctx) => {
    const id = int(ctx.params.id);
    ctx.db.tx(() => setActive(ctx.db, ctx, id, Boolean(bool(ctx.body.active))));
    return { ok: true, product: fullRow(ctx, id) };
  }, { perm: 'products.edit' });

  // الأرشفة للأدمن: المنتج يختفي من كل القوائم ويتحرر رمزه
  r.post('/api/products/:id/archive', (ctx) => {
    if (!can(ctx, 'admin')) throw forbidden('الأرشفة للأدمن فقط');
    const id = int(ctx.params.id);
    ctx.db.tx(() => setArchived(ctx.db, ctx, id, true));
    return { ok: true };
  }, { perm: 'admin' });

  r.post('/api/products/:id/unarchive', (ctx) => {
    const id = int(ctx.params.id);
    const p = ctx.db.get('SELECT * FROM products WHERE id = ?', id);
    if (!p || !p.is_archived) throw notFound();
    const old = p.archived_sku || (String(p.sku).includes('~') ? String(p.sku).split('~')[0] : null);
    const free = old && !ctx.db.get('SELECT id FROM products WHERE sku = ? AND id <> ?', old, id) && !skuNumberTaken(ctx.db, old, id);
    const want = str(ctx.body.new_sku).toUpperCase();
    if (!free && !want) throw bad(`الرمز ${old || ''} صار لمنتج آخر — أدخل رمزاً جديداً`, { need_sku: true });
    if (!free) assertSkuFree(ctx.db, want, id);
    ctx.db.tx(() => {
      setArchived(ctx.db, ctx, id, false);
      if (!free) ctx.db.run("UPDATE products SET sku = ?, archived_sku = NULL, updated_at = datetime('now','localtime') WHERE id = ?", want, id);
    });
    return { ok: true };
  }, { perm: 'admin' });

  // الموردون (قائمة مختصرة للاختيار)
  r.get('/api/suppliers/brief', (ctx) => ({ rows: ctx.db.all('SELECT id, name, code, auto_discount_pct FROM suppliers WHERE active = 1 ORDER BY name') }));
  r.get('/api/warehouses', (ctx) => ({ rows: ctx.db.all('SELECT * FROM warehouses ORDER BY id') }));
};

module.exports.cartonCost = cartonCost;
module.exports.suggestedPrice = suggestedPrice;
