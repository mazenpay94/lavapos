// © 2026 Lava Tools — MIT License (see LICENSE)
'use strict';
// الالتزامات، رأس المال، السجلات المالية، تبليغات الإلغاء (داخل البرنامج فقط)
const { bad, notFound } = require('../http');
const {
  int, num, str, getSetting, audit, today,
} = require('../lib/util');
const C = require('../lib/commitments');
const { capital } = require('../lib/capital');

function range(q) {
  return { from: q.from || '2000-01-01', to: q.to || '2999-12-31' };
}

module.exports = (r) => {
  // ===== الالتزامات (مثل البرنامج الحالي: الرصيد التراكمي، الفرعي، التخطي، تصفير الذمة، التسوية اليدوية) =====
  const FREQS = ['MONTHLY', 'WEEKLY', 'YEARLY', 'ONE_TIME'];
  const CCATS = ['RENT', 'WORKERS', 'ADS', 'TRANSPORT', 'REMITTANCE', 'COMMITMENT', 'OTHER'];
  const usdRate = (db) => num(getSetting(db, 'usd_rate', '1500')) || 1500;

  r.get('/api/commitments', (ctx) => {
    const rows = C.list(ctx.db);
    const active = rows.filter((c) => c.active);
    return {
      rows,
      summary: {
        due: active.reduce((s, c) => s + Math.max(0, c.remaining), 0),
        prepaid: active.reduce((s, c) => s + Math.max(0, -c.remaining), 0),
        monthly: active.filter((c) => c.frequency === 'MONTHLY').reduce((s, c) => s + (c.amount_iqd || 0), 0),
      },
    };
  }, { perm: ['commitments', 'finance'] });

  // يقبل حقول البرنامج الحالي (title/description/amount/currency_code/is_amount_known/recurrence_*/cash_account_id) أو حقولنا
  const cleanC = (b, cur = {}) => {
    const pick = (a, c, d) => (b[a] !== undefined ? b[a] : (b[c] !== undefined ? b[c] : d));
    const name = str(pick('title', 'name', cur.name));
    if (!name) throw bad('أدخل عنوان الالتزام');
    const freqIn = pick('recurrence_type', 'frequency', cur.frequency || 'MONTHLY');
    const frequency = FREQS.includes(freqIn) ? freqIn : 'MONTHLY';
    let dueDay = int(pick('recurrence_day', 'due_day', cur.due_day), frequency === 'WEEKLY' ? 0 : 1);
    if (frequency === 'MONTHLY') dueDay = Math.min(31, Math.max(1, dueDay || 1));
    if (frequency === 'WEEKLY') dueDay = Math.min(6, Math.max(0, dueDay));
    if (frequency === 'YEARLY') dueDay = Math.min(366, Math.max(1, dueDay || 1));
    const known = b.is_amount_known !== undefined ? (b.is_amount_known ? 1 : 0) : (cur.amount_known !== undefined ? cur.amount_known : 1);
    const amountIn = pick('amount', 'amount_iqd', cur.amount_iqd);
    const currency = pick('currency_code', 'currency', cur.currency || 'IQD') === 'USD' ? 'USD' : 'IQD';
    const cat = pick('expense_category', 'expense_category', cur.expense_category || 'OTHER');
    const boxIn = pick('cash_account_id', 'default_box_id', cur.default_box_id);
    const notesIn = pick('description', 'notes', cur.notes);
    return {
      name,
      party: b.party !== undefined ? (str(b.party) || null) : (cur.party || null),
      parent_id: b.parent_id !== undefined ? (int(b.parent_id) || null) : (cur.parent_id || null),
      frequency,
      amount_iqd: known ? Math.max(0, currency === 'USD' ? Math.round(num(amountIn) * 100) / 100 : Math.round(num(amountIn))) : 0,
      amount_known: known,
      currency,
      expense_category: CCATS.includes(cat) ? cat : 'OTHER',
      due_day: dueDay,
      start_date: str(b.start_date) || cur.start_date || today(),
      end_date: b.end_date !== undefined ? (str(b.end_date) || null) : (cur.end_date || null),
      default_box_id: boxIn ? int(boxIn) || null : null,
      notes: notesIn === null || notesIn === undefined ? null : (str(notesIn) || null),
      active: b.is_active !== undefined ? (b.is_active ? 1 : 0) : (b.active !== undefined ? (b.active === false ? 0 : 1) : (cur.active === undefined ? 1 : cur.active)),
    };
  };

  r.post('/api/commitments', (ctx) => {
    const c = cleanC(ctx.body);
    if (c.parent_id && !ctx.db.get('SELECT id FROM commitments WHERE id = ?', c.parent_id)) throw bad('الالتزام الأصلي غير موجود');
    const { id } = ctx.db.run(`INSERT INTO commitments (name, party, parent_id, frequency, amount_iqd, amount_known, currency, expense_category, due_day, start_date, end_date, default_box_id, notes, active, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, c.name, c.party, c.parent_id, c.frequency, c.amount_iqd, c.amount_known, c.currency, c.expense_category,
    c.due_day, c.start_date, c.end_date, c.default_box_id, c.notes, c.active, ctx.user.id);
    audit(ctx.db, ctx, 'commitment.create', 'commitment', id, c);
    return { id };
  }, { perm: 'commitments' });

  // تعديل جزئي (الوصف وحده، أو الإيقاف وحده…) مثل البرنامج الحالي
  r.put('/api/commitments/:id', (ctx) => {
    const id = int(ctx.params.id);
    const cur = ctx.db.get('SELECT * FROM commitments WHERE id = ?', id);
    if (!cur) throw notFound();
    const c = cleanC(ctx.body, cur);
    if (c.parent_id === id) throw bad('لا يكون الالتزام فرعياً لنفسه');
    // المثال الجاهز يبدأ حسابه من يوم تفعيله، ويصير بعدها التزاماً عادياً
    const started = cur.is_example && c.active;
    if (started && !str(ctx.body.start_date)) c.start_date = today();
    ctx.db.run(`UPDATE commitments SET name = ?, party = ?, parent_id = ?, frequency = ?, amount_iqd = ?, amount_known = ?, currency = ?, expense_category = ?, due_day = ?,
      start_date = ?, end_date = ?, default_box_id = ?, notes = ?, active = ?, is_example = ? WHERE id = ?`, c.name, c.party, c.parent_id, c.frequency, c.amount_iqd, c.amount_known,
    c.currency, c.expense_category, c.due_day, c.start_date, c.end_date, c.default_box_id, c.notes, c.active, started ? 0 : cur.is_example, id);
    // نقل الأصل بين «مصاريف» و«عمال» ينقل فروعه معه فتُحسب دفعاتها بنفس القسم
    if ((c.expense_category === 'WORKERS') !== (cur.expense_category === 'WORKERS')) ctx.db.run('UPDATE commitments SET expense_category = ? WHERE parent_id = ?', c.expense_category, id);
    audit(ctx.db, ctx, 'commitment.update', 'commitment', id, ctx.body);
    return { ok: true };
  }, { perm: 'commitments' });

  // حذف التزام مع فروعه ودفعاتها (دفعاته النقدية ترجع للصندوق)
  const voidCashTx = (ctx, txId) => {
    const t = txId ? ctx.db.get('SELECT * FROM cash_tx WHERE id = ? AND is_void = 0', txId) : null;
    if (!t) return;
    ctx.db.run(`INSERT INTO cash_tx_audit (tx_id, action, type, box_id, currency, old_amount, new_amount, old_note, new_note, changed_by)
      VALUES (?, 'DELETE', ?, ?, ?, ?, NULL, ?, NULL, ?)`, t.id, t.type, t.box_id, t.currency, Math.abs(t.amount), t.notes || null, ctx.user.id);
    ctx.db.run("UPDATE cash_tx SET is_void = 1, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?", ctx.user.id, t.id);
  };
  r.del('/api/commitments/:id', (ctx) => {
    const id = int(ctx.params.id);
    if (!ctx.db.get('SELECT id FROM commitments WHERE id = ?', id)) throw notFound();
    const ids = [...ctx.db.all('SELECT id FROM commitments WHERE parent_id = ?', id).map((x) => x.id), id];
    ctx.db.tx(() => {
      for (const cid of ids) {
        for (const p of ctx.db.all('SELECT cash_tx_id FROM commitment_payments WHERE commitment_id = ? AND cash_tx_id IS NOT NULL', cid)) voidCashTx(ctx, p.cash_tx_id);
        ctx.db.run('DELETE FROM commitment_payments WHERE commitment_id = ?', cid);
        ctx.db.run('DELETE FROM commitments WHERE id = ?', cid);
      }
    });
    audit(ctx.db, ctx, 'commitment.delete', 'commitment', id, { with_children: ids.length - 1 });
    return { ok: true };
  }, { perm: 'admin' });

  r.get('/api/commitments/:id/payments', (ctx) => {
    const c = ctx.db.get('SELECT * FROM commitments WHERE id = ?', int(ctx.params.id));
    if (!c) throw notFound();
    const rows = ctx.db.all(`SELECT p.*, b.name AS box_name, u.full_name AS user_name FROM commitment_payments p LEFT JOIN cash_boxes b ON b.id = p.box_id
      LEFT JOIN users u ON u.id = p.user_id WHERE p.commitment_id = ? ORDER BY p.at DESC, p.id DESC`, c.id).map((p) => ({
      ...p,
      amount: c.currency === 'USD' ? (p.currency === 'USD' ? Number(p.amount_currency) || 0 : 0) : p.amount_iqd,
      currency_code: c.currency || 'IQD',
      paid_at: p.at,
      note: p.notes,
      created_by_name: p.user_name,
      cash_account_name: p.box_name,
    }));
    return { rows, due_dates: C.dueDates(c, today()).slice(-24).reverse() };
  }, { perm: ['commitments', 'finance'] });

  // إدخال دفعة/تسوية بعملة الالتزام
  const insertPayment = (ctx, c, o) => {
    const currency = c.currency === 'USD' ? 'USD' : 'IQD';
    const rate = currency === 'USD' ? usdRate(ctx.db) : 1;
    const amount = currency === 'USD' ? Math.round(o.amount * 100) / 100 : Math.round(o.amount);
    let txId = null;
    if (o.box_id) {
      const box = ctx.db.get('SELECT * FROM cash_boxes WHERE id = ? AND active = 1', o.box_id);
      if (!box) throw bad('اختر الصندوق');
      const parent = c.parent_id ? ctx.db.val('SELECT name FROM commitments WHERE id = ?', c.parent_id) : null;
      const full = parent ? `${parent} / ${c.name}` : c.name;
      txId = ctx.db.run(`INSERT INTO cash_tx (box_id, currency, amount, type, category, ref_type, ref_id, notes, user_id, at)
        VALUES (?, ?, ?, 'EXPENSE', ?, 'commitment', ?, ?, ?, COALESCE(?, datetime('now','localtime')))`,
      box.id, currency, -amount, c.expense_category || 'COMMITMENT', c.id, `التزام: ${full}${o.note ? ` - ${o.note}` : ''}`, ctx.user.id, o.at || null).id;
    }
    return ctx.db.run(`INSERT INTO commitment_payments (commitment_id, amount_iqd, kind, box_id, currency, amount_currency, cash_tx_id, notes, user_id, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')))`, c.id, Math.round(amount * rate), o.kind || 'PAYMENT', o.box_id || null, currency, amount,
    txId, o.note || null, ctx.user.id, o.at || null).id;
  };

  // دفعة (من صندوق أو «بدون صندوق»)
  r.post('/api/commitments/:id/payments', (ctx) => {
    const id = int(ctx.params.id);
    const c = ctx.db.get('SELECT * FROM commitments WHERE id = ?', id);
    if (!c) throw notFound();
    if (c.is_example) throw bad('فعّل الالتزام أولاً');
    const b = ctx.body;
    const cur = b.currency_code || b.currency;
    if (cur && cur !== (c.currency || 'IQD')) throw bad(`عملة الدفعة (${cur}) لا تطابق عملة الالتزام (${c.currency || 'IQD'})`);
    const amount = num(b.amount);
    if (!amount) throw bad('أدخل مبلغ صحيح');
    const kind = b.kind === 'ADJUST' ? 'ADJUST' : 'PAYMENT';
    const boxId = kind === 'PAYMENT' ? (b.cash_account_id !== undefined ? (int(b.cash_account_id) || null) : (int(b.box_id) || c.default_box_id || null)) : null;
    const pid = ctx.db.tx(() => {
      const p = insertPayment(ctx, c, {
        amount, kind, box_id: boxId, note: str(b.note || b.notes) || null, at: b.date ? `${b.date} 12:00:00` : null,
      });
      // التزام لمرة واحدة يتوقف بعد دفعه (مثل البرنامج الحالي)
      if (c.frequency === 'ONE_TIME' && kind === 'PAYMENT') ctx.db.run('UPDATE commitments SET active = 0 WHERE id = ?', c.id);
      return p;
    });
    audit(ctx.db, ctx, kind === 'ADJUST' ? 'commitment.adjust' : 'commitment.pay', 'commitment', id, { amount, box: boxId });
    return { id: pid };
  }, { perm: 'commitments' });

  // تخطي الاستحقاق: تسوية بقيمة الدورة بتاريخ الاستحقاق (بلا صندوق)
  r.post('/api/commitments/:id/skip', (ctx) => {
    const c = C.get(ctx.db, int(ctx.params.id));
    if (!c) throw notFound();
    if (c.frequency === 'ONE_TIME') return { ok: true };
    if (c.amount_known && c.amount_iqd) {
      ctx.db.tx(() => insertPayment(ctx, c, {
        amount: c.amount_iqd, kind: 'ADJUST', note: 'تخطي استحقاق (تسوية تلقائية)', at: c.next_due_date ? `${c.next_due_date} 12:00:00` : null,
      }));
    }
    audit(ctx.db, ctx, 'commitment.skip', 'commitment', c.id, { due: c.next_due_date });
    return { ok: true };
  }, { perm: 'commitments' });

  // تصفير الذمة: تسوية تُرجع الرصيد إلى صفر
  r.post('/api/commitments/:id/reset-balance', (ctx) => {
    const c = C.get(ctx.db, int(ctx.params.id));
    if (!c) throw notFound();
    const bal = Number(c.credit_balance || 0);
    if (bal) ctx.db.tx(() => insertPayment(ctx, c, { amount: -bal, kind: 'ADJUST', note: 'تصفير ذمة (تسوية تلقائية)' }));
    audit(ctx.db, ctx, 'commitment.reset', 'commitment', c.id, { balance: bal });
    return { ok: true };
  }, { perm: 'commitments' });

  // تسوية يدوية (سلفة/خصم موجب، زيادة مستحقات سالب) بلا مساس بالصندوق
  r.post('/api/commitments/:id/adjust', (ctx) => {
    const c = ctx.db.get('SELECT * FROM commitments WHERE id = ?', int(ctx.params.id));
    if (!c) throw notFound();
    const amount = num(ctx.body.amount);
    if (!amount) throw bad('قيمة التسوية يجب أن تكون رقماً غير صفر');
    const pid = ctx.db.tx(() => insertPayment(ctx, c, { amount, kind: 'ADJUST', note: str(ctx.body.note) || 'تسوية يدوية' }));
    audit(ctx.db, ctx, 'commitment.adjust', 'commitment', c.id, { amount });
    return { id: pid };
  }, { perm: 'admin' });

  r.del('/api/commitment-payments/:id', (ctx) => {
    const p = ctx.db.get('SELECT * FROM commitment_payments WHERE id = ?', int(ctx.params.id));
    if (!p) throw notFound();
    ctx.db.tx(() => {
      voidCashTx(ctx, p.cash_tx_id);
      ctx.db.run('DELETE FROM commitment_payments WHERE id = ?', p.id);
    });
    audit(ctx.db, ctx, 'commitment.payment.delete', 'commitment', p.commitment_id, p);
    return { ok: true };
  }, { perm: 'admin' });

  // ===== رأس المال =====
  r.get('/api/capital', (ctx) => ({
    live: capital(ctx.db),
    snapshots: ctx.db.all('SELECT s.*, u.full_name AS user_name FROM capital_snapshots s LEFT JOIN users u ON u.id = s.created_by ORDER BY s.record_date DESC, s.id DESC LIMIT 120')
      .map((s) => ({ ...s, details: JSON.parse(s.details || '{}') })),
  }), { perm: 'capital' });

  r.post('/api/capital/snapshot', (ctx) => {
    const c = capital(ctx.db);
    const d = today();
    ctx.db.run('DELETE FROM capital_snapshots WHERE record_date = ?', d);
    const a = c.assets;
    const fmtN = (n) => Number(Math.round(n)).toLocaleString('en-US');
    const note = str(ctx.body.note) || `نقد: ${fmtN(a.cash_iqd + a.cash_usd_iqd)} | مخزون: ${fmtN(a.stock_iqd + a.pending_goods_iqd + a.sent_goods_iqd)} | ذمم: ${fmtN(a.customer_debts_iqd + a.carrier_due_iqd)}`;
    const { id } = ctx.db.run('INSERT INTO capital_snapshots (record_date, total_iqd, details, note, created_by) VALUES (?, ?, ?, ?, ?)',
      d, c.capital_iqd, JSON.stringify(c), note, ctx.user.id);
    return { id, capital_iqd: c.capital_iqd };
  }, { perm: 'capital' });

  r.del('/api/capital/snapshots/:id', (ctx) => {
    ctx.db.run('DELETE FROM capital_snapshots WHERE id = ?', int(ctx.params.id));
    return { ok: true };
  }, { perm: 'admin' });

  // ===== السجلات =====
  r.get('/api/records/:kind', (ctx) => {
    const { from, to } = range(ctx.query);
    const db = ctx.db;
    switch (ctx.params.kind) {
      case 'receipts': // سندات القبض والسماح
        return {
          rows: db.all(`SELECT p.*, c.name AS customer_name, c.phone, b.name AS box_name, u.full_name AS user_name FROM customer_payments p
            JOIN customers c ON c.id = p.customer_id LEFT JOIN cash_boxes b ON b.id = p.box_id LEFT JOIN users u ON u.id = p.user_id
            WHERE date(p.at) BETWEEN ? AND ? ORDER BY p.id DESC LIMIT 2000`, from, to),
        };
      case 'daily': { // الأرصدة اليومية لكل صندوق (رصيد آخر اليوم)
        const boxes = db.all('SELECT id, name, opening_iqd, opening_usd FROM cash_boxes WHERE active = 1 ORDER BY id');
        const days = db.all(`SELECT DISTINCT date(at) d FROM cash_tx WHERE is_void = 0 AND date(at) BETWEEN ? AND ? ORDER BY d DESC LIMIT 120`, from, to).map((x) => x.d);
        const rows = days.map((d) => ({
          date: d,
          boxes: boxes.map((b) => ({
            box: b.name,
            iqd: b.opening_iqd + (db.val("SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = 'IQD' AND is_void = 0 AND date(at) <= ?", b.id, d) || 0),
            usd: b.opening_usd + (db.val("SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = 'USD' AND is_void = 0 AND date(at) <= ?", b.id, d) || 0),
            in: db.val("SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = 'IQD' AND is_void = 0 AND date(at) = ? AND amount > 0", b.id, d) || 0,
            out: db.val("SELECT COALESCE(SUM(amount),0) FROM cash_tx WHERE box_id = ? AND currency = 'IQD' AND is_void = 0 AND date(at) = ? AND amount < 0", b.id, d) || 0,
          })),
        }));
        return { rows };
      }
      case 'transfers':
        return {
          rows: db.all(`SELECT a.at, a.currency, -a.amount AS amount, fb.name AS from_box, c.currency AS to_currency, c.amount AS to_amount, tb.name AS to_box, a.notes, u.full_name AS user_name, a.type
            FROM cash_tx a JOIN cash_tx c ON c.id = a.counter_tx_id JOIN cash_boxes fb ON fb.id = a.box_id JOIN cash_boxes tb ON tb.id = c.box_id LEFT JOIN users u ON u.id = a.user_id
            WHERE a.amount < 0 AND a.type IN ('TRANSFER_OUT','EXCHANGE') AND a.is_void = 0 AND date(a.at) BETWEEN ? AND ? ORDER BY a.id DESC LIMIT 1000`, from, to),
        };
      case 'prices': // تغيير الأسعار
        return {
          rows: db.all(`SELECT h.*, p.name AS product_name, p.sku, u.full_name AS user_name FROM product_price_history h JOIN products p ON p.id = h.product_id
            LEFT JOIN users u ON u.id = h.user_id WHERE date(h.changed_at) BETWEEN ? AND ? ORDER BY h.id DESC LIMIT 2000`, from, to),
        };
      case 'discounts': // الخصومات والعربون
        return {
          rows: db.all(`SELECT o.id, o.order_code, o.created_at, o.cust_name, o.product_name, o.subtotal_iqd, o.discount_iqd, o.advance_iqd, o.total_iqd, o.status, u.full_name AS user_name
            FROM orders o LEFT JOIN users u ON u.id = o.created_by WHERE (o.discount_iqd > 0 OR o.advance_iqd > 0) AND o.status NOT IN ('CANCELLED')
            AND date(o.created_at) BETWEEN ? AND ? ORDER BY o.id DESC LIMIT 2000`, from, to),
        };
      case 'below-cost': // بيع بأقل من الكلفة
        return {
          rows: db.all(`SELECT o.id, o.order_code, o.created_at, o.cust_name, o.product_name, o.sku, o.total_iqd, o.cost_iqd, o.delivery_fee_iqd,
              o.total_iqd - o.cost_iqd - (CASE WHEN o.channel = 'online' THEN o.delivery_fee_iqd ELSE 0 END) AS profit, o.status, u.full_name AS user_name
            FROM orders o LEFT JOIN users u ON u.id = o.created_by WHERE o.status NOT IN ('CANCELLED','RETURNED')
            AND o.total_iqd - o.cost_iqd - (CASE WHEN o.channel = 'online' THEN o.delivery_fee_iqd ELSE 0 END) < 0
            AND date(o.created_at) BETWEEN ? AND ? ORDER BY profit LIMIT 2000`, from, to),
        };
      case 'audit':
        if (!ctx.user || ctx.user.role !== 'admin') throw bad('للأدمن فقط');
        return {
          rows: db.all(`SELECT a.*, u.full_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
            WHERE date(a.at) BETWEEN ? AND ? ORDER BY a.id DESC LIMIT 2000`, from, to),
        };
      default:
        throw notFound();
    }
  }, { perm: ['capital', 'finance'] });

  // ===== تبليغات داخل البرنامج =====
  r.get('/api/notifications', (ctx) => {
    const unread = ctx.db.val('SELECT COUNT(*) FROM notifications WHERE read_at IS NULL');
    const rows = ctx.db.all(`SELECT n.*, u.full_name AS by_name FROM notifications n LEFT JOIN users u ON u.id = n.by_user
      ORDER BY n.id DESC LIMIT ?`, int(ctx.query.limit, 100));
    return { unread, rows };
  }, { perm: 'admin' });

  r.post('/api/notifications/read', (ctx) => {
    ctx.db.run("UPDATE notifications SET read_at = datetime('now','localtime'), read_by = ? WHERE read_at IS NULL", ctx.user.id);
    return { ok: true };
  }, { perm: 'admin' });
};
