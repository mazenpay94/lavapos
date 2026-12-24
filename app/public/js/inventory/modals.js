// © 2026 Lava Tools — MIT License (see LICENSE)
// نوافذ المخزون: تسوية مخزون، تحويل بين المخازن (مثل البرنامج الحالي) + فك/إغلاق كارتون
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import { twModal, btn, busy } from '../tw.js';
import {
  esc, ic, selectField, fmtNum,
} from './kit.js';

const inputCls = 'w-full px-3 py-2 border border-gray-300 rounded-lg';
const noSpin = '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';
const modeBtn = (on, color) => `flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${on ? `${color} text-white` : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`;
const whOptions = (whs, first) => [{ value: '', label: first }, ...whs.map((w) => ({ value: w.id, label: w.name }))];

// بحث المنتج بقائمة منسدلة: المفعّل افتراضاً، وزر «ابحث بغير المفعّل» لو ما طلع شي
function productPicker(root, {
  products, initial, extra, onPick,
}) {
  const box = root.querySelector('[data-pp]');
  box.innerHTML = `<label class="block text-sm font-medium text-gray-700 mb-1">المنتج *</label>
    <input type="text" data-ppi class="${inputCls}" placeholder="ابحث عن المنتج..." autocomplete="off">
    <button type="button" data-ppx class="absolute left-2 top-8 text-gray-400 hover:text-gray-600 hidden">✕</button>
    <div data-ppl class="absolute z-50 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto hidden"></div>`;
  const inp = box.querySelector('[data-ppi]');
  const clr = box.querySelector('[data-ppx]');
  const list = box.querySelector('[data-ppl]');
  const st = { id: '', search: '', inactive: false, open: false };
  const selected = () => products.find((p) => String(p.id) === String(st.id));
  const draw = () => {
    const p = selected();
    inp.value = st.id ? (p ? `${p.name} (${p.sku})` : 'جارٍ تحميل المنتج…') : st.search;
    clr.classList.toggle('hidden', !st.id);
    list.classList.toggle('hidden', !(st.open && !st.id));
    if (!st.open || st.id) return;
    const q = st.search.toLowerCase();
    const matched = products.filter((x) => String(x.name || '').toLowerCase().includes(q) || String(x.sku || '').toLowerCase().includes(q));
    const inactive = matched.filter((x) => x.is_active === false);
    const shown = st.inactive ? matched : matched.filter((x) => x.is_active !== false);
    if (!shown.length) {
      list.innerHTML = inactive.length ? `<div class="px-3 py-2 text-sm text-gray-600"><div class="mb-1">غير متوفر بالمنتجات المفعّلة</div>
        <button type="button" data-ppin class="text-blue-600 hover:underline font-medium">هل ترغب بالبحث بغير المفعّل؟ (${inactive.length})</button></div>`
        : '<div class="px-3 py-2 text-sm text-gray-500">لا توجد نتائج</div>';
    } else {
      list.innerHTML = shown.slice(0, 20).map((x) => `<button type="button" data-ppo="${x.id}" class="w-full text-right px-3 py-2 text-sm hover:bg-blue-50 border-b border-gray-100 last:border-0">
        ${esc(x.name)} <span class="text-gray-400">(${esc(x.sku)})</span>${x.is_active === false ? '<span class="text-xs mr-2 px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">مطفأ</span>' : ''}${extra ? extra(x) : ''}</button>`).join('');
    }
  };
  inp.addEventListener('input', () => {
    st.search = inp.value; st.id = ''; st.inactive = false; st.open = true; draw(); onPick(null);
  });
  inp.addEventListener('focus', () => { st.open = true; draw(); });
  clr.addEventListener('click', () => {
    st.id = ''; st.search = ''; st.inactive = false; draw(); onPick(null);
  });
  list.addEventListener('click', (e) => {
    const inb = e.target.closest('[data-ppin]');
    if (inb) { st.inactive = true; draw(); return; }
    const o = e.target.closest('[data-ppo]');
    if (!o) return;
    st.id = Number(o.dataset.ppo); st.search = ''; st.open = false; draw();
    onPick(selected());
  });
  // نقرة خارج الحقل تغلق القائمة
  root.addEventListener('mousedown', (e) => { if (!box.contains(e.target) && st.open) { st.open = false; draw(); } });
  if (initial) st.id = initial;
  draw();
  return {
    selected,
    redraw: draw,
  };
}

async function sourceBalance(productId, warehouseId) {
  const d = await api.get(`/api/inventory/balance${qs({ product_id: productId, warehouse_id: warehouseId })}`, { quiet: true });
  const row = d.rows[0];
  return { balance: Number(row?.balance ?? 0), pieces: Number(row?.pieces_remaining ?? 0) };
}

// ===== تسوية مخزون =====
export function openAdjustment({
  warehouses, products, preset, onSaved,
}) {
  const st = {
    mode: preset ? preset.mode : 'carton', sign: 1, product: null, wid: preset ? preset.warehouseId : (warehouses[0]?.id ?? ''),
  };
  const form = document.createElement('form');
  form.className = 'space-y-4';
  form.innerHTML = `<div class="flex gap-2">
      <button type="button" data-mode="carton">📦 كارتون</button>
      <button type="button" data-mode="piece">🔹 قطعة</button>
      <button type="button" data-mode="count" title="ضبط الرصيد على الكمية المعدودة فعلياً (كراتين + قطع مفتوحة)">🧮 ضبط على المعدود</button>
    </div>
    <div class="relative" data-pp></div>
    <div class="text-xs text-orange-600 bg-orange-50 p-2 rounded hidden" data-pack></div>
    ${selectField({ label: 'المخزن *', attrs: 'data-wh', options: whOptions(warehouses, 'اختر المخزن'), value: st.wid })}
    <div data-qtybox>
      <label class="block text-sm font-medium text-gray-700 mb-1" data-qlbl>الكمية *</label>
      <div class="flex gap-2">
        <button type="button" data-sign="1">➕ إضافة</button>
        <button type="button" data-sign="-1">➖ سحب</button>
        <input type="number" data-qty class="flex-1 min-w-0 px-3 py-2 border rounded-lg ${noSpin}">
      </div>
    </div>
    <div class="space-y-2 hidden" data-countbox>
      <div class="text-xs bg-gray-50 border border-gray-200 p-2 rounded flex items-center justify-between"><span class="text-gray-600">الرصيد الحالي:</span><span class="font-bold text-gray-800" data-cur>—</span></div>
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block text-sm font-medium text-gray-700 mb-1">الكراتين المعدودة *</label><input type="number" step="1" data-cc class="${inputCls} ${noSpin}" dir="ltr"></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">القطع المفتوحة المعدودة</label><input type="number" step="1" min="0" data-cl value="0" class="${inputCls} ${noSpin}" dir="ltr"></div>
      </div>
    </div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظة</label><input type="text" data-note class="${inputCls}" placeholder="سبب التسوية..."></div>
    <div class="flex justify-end gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', 'حفظ التسوية', 'type="submit" data-save')}</div>`;
  const m = twModal({ title: 'تسوية مخزون', body: form });
  const $ = (s) => form.querySelector(s);
  const qty = $('[data-qty]');
  const loadCount = async () => {
    const cur = $('[data-cur]');
    if (st.mode !== 'count' || !st.product || !st.wid) { cur.textContent = '—'; return; }
    try {
      const b = await sourceBalance(st.product.id, st.wid);
      cur.textContent = `${fmtNum(b.balance)} كارتون${b.pieces ? ` + ${fmtNum(b.pieces)} قطعة` : ''}`;
      if ($('[data-cc]').value === '') { $('[data-cc]').value = b.balance; $('[data-cl]').value = b.pieces; }
    } catch (_) { cur.textContent = '—'; }
  };
  const paint = () => {
    form.querySelectorAll('[data-mode]').forEach((b) => {
      const on = b.dataset.mode === st.mode;
      b.className = modeBtn(on, b.dataset.mode === 'carton' ? 'bg-blue-600' : b.dataset.mode === 'piece' ? 'bg-orange-500' : 'bg-purple-600');
    });
    form.querySelectorAll('[data-sign]').forEach((b) => {
      const on = Number(b.dataset.sign) === st.sign;
      b.className = `px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap transition-colors ${on ? (st.sign === 1 ? 'bg-green-600 text-white' : 'bg-red-600 text-white') : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`;
    });
    const piece = st.mode === 'piece';
    qty.className = `flex-1 min-w-0 px-3 py-2 border rounded-lg ${noSpin} ${st.sign === -1 ? 'border-red-300 text-red-700' : piece ? 'border-orange-300 focus:ring-orange-500' : 'border-gray-300'}`;
    qty.inputMode = piece ? 'numeric' : 'decimal';
    qty.step = piece ? '1' : 'any';
    qty.placeholder = piece ? 'مثال: 5' : 'مثال: 0.5';
    $('[data-qlbl]').textContent = piece ? 'عدد القطع *' : 'الكمية *';
    $('[data-qtybox]').classList.toggle('hidden', st.mode === 'count');
    $('[data-countbox]').classList.toggle('hidden', st.mode !== 'count');
    const pk = Number(st.product?.pack_size || 1);
    const pack = $('[data-pack]');
    pack.textContent = `📦 التعبئة: ${pk} قطعة/كارتون`;
    pack.classList.toggle('hidden', !(st.mode !== 'carton' && st.product && pk > 1));
    $('[data-save]').innerHTML = piece ? '🔹 حفظ تسوية القطع' : 'حفظ التسوية';
  };
  const picker = productPicker(form, {
    products,
    initial: preset ? preset.productId : '',
    extra: (p) => (st.mode === 'piece' ? `<span class="text-orange-500 text-xs mr-2">تعبئة: ${esc(p.pack_size || 1)}</span>` : ''),
    onPick: (p) => {
      st.product = p; $('[data-cc]').value = ''; paint(); loadCount();
    },
  });
  st.product = picker.selected() || null;
  form.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    st.mode = b.dataset.mode; qty.value = ''; picker.redraw(); paint(); loadCount();
  }));
  form.querySelectorAll('[data-sign]').forEach((b) => b.addEventListener('click', () => { st.sign = Number(b.dataset.sign); paint(); }));
  qty.addEventListener('input', () => {
    const v = Number(qty.value);
    // «-» من الكيبورد ⇒ زر السحب
    if (v < 0) { st.sign = -1; qty.value = String(Math.abs(v)); paint(); }
  });
  $('[data-wh]').addEventListener('change', (e) => { st.wid = Number(e.target.value) || ''; $('[data-cc]').value = ''; loadCount(); });
  $('[data-cancel]').addEventListener('click', () => m.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const save = $('[data-save]');
    const note = $('[data-note]').value.trim();
    const amount = Math.abs(Number(qty.value) || 0);
    if (st.mode === 'count') {
      if (!st.product || !st.wid || $('[data-cc]').value === '') { toast('يرجى ملء جميع الحقول', 'err'); return; }
    } else if (!st.product || !st.wid || amount === 0) { toast('يرجى ملء جميع الحقول', 'err'); return; }
    if (st.mode === 'piece' && !Number.isInteger(amount)) { toast('عدد القطع يجب أن يكون صحيحاً', 'err'); return; }
    busy(save, true);
    try {
      if (st.mode === 'count') {
        await api.post('/api/inventory/adjust', {
          product_id: st.product.id, warehouse_id: st.wid, mode: 'count', cartons: $('[data-cc]').value, loose_pieces: $('[data-cl]').value || 0, note: note || 'ضبط على المعدود',
        });
        toast('تم ضبط الرصيد على المعدود', 'ok');
      } else if (st.mode === 'piece') {
        await api.post('/api/inventory/adjust', {
          product_id: st.product.id, warehouse_id: st.wid, unit: 'piece', qty: st.sign * amount, note: note || 'تسوية قطع',
        });
        toast(`تم تسوية ${amount} قطعة`, 'ok');
      } else {
        await api.post('/api/inventory/adjust', {
          product_id: st.product.id, warehouse_id: st.wid, unit: 'carton', qty: st.sign * amount, note: note || undefined,
        });
        toast('تم إنشاء التسوية', 'ok');
      }
      m.close();
      if (onSaved) onSaved();
    } catch (_) {
      busy(save, false);
    }
  });
  paint();
  loadCount();
  return m;
}

// ===== تحويل بين المخازن =====
export function openTransfer({
  warehouses, products, balances, onSaved,
}) {
  const st = {
    mode: 'carton', product: null, from: warehouses[0]?.id ?? '', to: warehouses[1]?.id ?? '', src: null, srcStock: null, sel: null,
  };
  const form = document.createElement('form');
  form.className = 'space-y-4';
  form.innerHTML = `<div class="flex gap-2"><button type="button" data-mode="carton">📦 كارتون</button><button type="button" data-mode="piece">🔹 قطعة</button></div>
    <div class="relative" data-pp></div>
    <div class="grid grid-cols-[1fr_auto_1fr] gap-2 items-end">
      <div data-fromw></div>
      <button type="button" data-swap class="mb-1 p-2 text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded-lg border border-gray-300" title="تبديل">${ic('arrow-left-right', 'w-4 h-4')}</button>
      <div data-tow></div>
    </div>
    <div class="text-xs bg-gray-50 border border-gray-200 p-2 rounded flex items-center justify-between hidden" data-avail><span class="text-gray-600">الرصيد المتاح في المصدر:</span><span class="font-bold text-gray-800" data-availv></span></div>
    <div class="text-xs text-orange-600 bg-orange-50 p-2 rounded hidden" data-pack></div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1" data-qlbl>عدد الكراتين *</label>
      <input type="number" min="1" step="1" data-qty class="w-full px-3 py-2 border rounded-lg ${noSpin} border-gray-300"></div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظة</label><input type="text" data-note class="${inputCls}" placeholder="سبب التحويل..."></div>
    <div class="flex justify-end gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', '📦 تحويل الكراتين', 'type="submit" data-save')}</div>`;
  const m = twModal({ title: 'تحويل بين المخازن', body: form });
  const $ = (s) => form.querySelector(s);
  const qty = $('[data-qty]');
  const drawWh = () => {
    $('[data-fromw]').innerHTML = selectField({ label: 'من مخزن *', attrs: 'data-from', options: whOptions(warehouses, 'اختر'), value: st.from });
    $('[data-tow]').innerHTML = selectField({ label: 'إلى مخزن *', attrs: 'data-to', options: whOptions(warehouses, 'اختر'), value: st.to });
    $('[data-from]').addEventListener('change', (e) => { st.from = Number(e.target.value) || ''; loadSrc(); loadSel(); });
    $('[data-to]').addEventListener('change', (e) => { st.to = Number(e.target.value) || ''; });
  };
  // بذرة فورية من أرصدة الصفحة، ثم أرصدة مخزن المصدر كلها بطلب واحد
  const seed = () => {
    const mp = new Map();
    for (const b of balances || []) if (Number(b.warehouse_id) === Number(st.from)) mp.set(Number(b.product_id), { balance: Number(b.balance) || 0, pieces: Number(b.pieces_remaining) || 0 });
    return mp;
  };
  const stockMap = () => st.srcStock || seed();
  const availabilityOf = (p) => {
    const mp = stockMap();
    if (!st.srcStock && !mp.size) return null;
    const s = mp.get(Number(p.id)) || { balance: 0, pieces: 0 };
    const q = st.mode === 'piece' ? Math.max(0, s.balance) * (Number(p.pack_size) || 1) + s.pieces : s.balance;
    const unit = st.mode === 'piece' ? 'قطعة' : 'كارتون';
    return { text: q > 0 ? `متوفر: ${fmtNum(q)} ${unit}` : q < 0 ? `عجز: ${fmtNum(Math.abs(q))} ${unit}` : 'غير متوفر', ok: q > 0 };
  };
  const paint = () => {
    form.querySelectorAll('[data-mode]').forEach((b) => { b.className = modeBtn(b.dataset.mode === st.mode, b.dataset.mode === 'carton' ? 'bg-blue-600' : 'bg-orange-500'); });
    const piece = st.mode === 'piece';
    qty.className = `w-full px-3 py-2 border rounded-lg ${noSpin} ${piece ? 'border-orange-300 focus:ring-orange-500' : 'border-gray-300'}`;
    qty.placeholder = piece ? 'عدد القطع المنقولة' : 'عدد الكراتين المنقولة';
    $('[data-qlbl]').textContent = piece ? 'عدد القطع *' : 'عدد الكراتين *';
    $('[data-save]').innerHTML = piece ? '🔹 تحويل القطع' : '📦 تحويل الكراتين';
    const pk = Number(st.product?.pack_size || 1);
    const pack = $('[data-pack]');
    pack.textContent = `📦 التعبئة: ${pk} قطعة/كارتون`;
    pack.classList.toggle('hidden', !(piece && st.product && pk > 1));
    const row = st.product ? stockMap().get(Number(st.product.id)) : undefined;
    const sel = st.sel && (st.sel.balance !== 0 || st.sel.pieces !== 0) ? st.sel : (row || st.sel);
    const av = $('[data-avail]');
    av.classList.toggle('hidden', !(st.product && st.from && sel));
    if (sel) $('[data-availv]').textContent = piece ? `${Math.max(0, sel.balance) * pk + sel.pieces} قطعة` : `${sel.balance} كارتون`;
  };
  const picker = productPicker(form, {
    products,
    extra: (p) => {
      const a = availabilityOf(p);
      return `${a ? `<span class="text-xs mr-2 font-medium ${a.ok ? 'text-green-600' : 'text-red-500'}">${esc(a.text)}</span>` : ''}${st.mode === 'piece' ? `<span class="text-orange-500 text-xs mr-2">تعبئة: ${esc(p.pack_size || 1)}</span>` : ''}`;
    },
    onPick: (p) => { st.product = p; loadSel(); paint(); },
  });
  async function loadSel() {
    st.sel = null;
    if (!st.product || !st.from) { paint(); return; }
    const key = `${st.product.id}-${st.from}`;
    st.selKey = key;
    try {
      const b = await sourceBalance(st.product.id, st.from);
      if (st.selKey === key) { st.sel = b; paint(); }
    } catch (_) { /* نكتفي بخريطة المخزن */ }
  }
  async function loadSrc() {
    st.srcStock = null;
    if (!st.from) { picker.redraw(); paint(); return; }
    const wid = st.from;
    try {
      const d = await api.get(`/api/inventory/balance${qs({ warehouse_id: wid, exclude_zero: 1 })}`, { quiet: true });
      if (wid !== st.from) return;
      const mp = new Map();
      for (const r of d.rows) mp.set(Number(r.product_id), { balance: Number(r.balance) || 0, pieces: Number(r.pieces_remaining) || 0 });
      st.srcStock = mp;
      picker.redraw(); paint();
    } catch (_) { /* البذرة تكفي */ }
  }
  form.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { st.mode = b.dataset.mode; qty.value = ''; picker.redraw(); paint(); }));
  $('[data-swap]').addEventListener('click', () => { [st.from, st.to] = [st.to, st.from]; drawWh(); loadSrc(); loadSel(); });
  qty.addEventListener('input', () => { if (qty.value !== '') qty.value = String(Math.max(0, Math.floor(Number(qty.value) || 0))); });
  $('[data-cancel]').addEventListener('click', () => m.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = Number(qty.value);
    if (!st.product || !st.from || !st.to || !n || n <= 0) { toast('يرجى ملء جميع الحقول', 'err'); return; }
    if (Number(st.from) === Number(st.to)) { toast('لا يمكن النقل لنفس المخزن', 'err'); return; }
    const save = $('[data-save]');
    busy(save, true);
    try {
      await api.post('/api/inventory/transfer', {
        product_id: st.product.id, from: st.from, to: st.to, unit: st.mode, qty: n, note: $('[data-note]').value.trim() || undefined,
      });
      toast(st.mode === 'piece' ? `تم تحويل ${n} قطعة` : `تم تحويل ${n} كارتون`, 'ok');
      m.close();
      if (onSaved) onSaved();
    } catch (_) {
      busy(save, false);
    }
  });
  drawWh();
  paint();
  loadSrc();
  return m;
}

// ===== فك كارتون (كارتون ⇐ قطع مفتوحة) / إغلاق كارتون (قطع ⇐ كارتون) =====
export function openCartonOp({ op, row, onSaved }) {
  const open = op === 'open';
  const pk = Number(row.pack_size) || 1;
  const form = document.createElement('form');
  form.className = 'space-y-4';
  form.innerHTML = `<div class="bg-gray-50 rounded-lg p-4 text-sm space-y-1">
      <div class="font-bold text-gray-900">${esc(row.product_name)} <span class="text-gray-400 font-normal">(${esc(row.sku)})</span></div>
      <div class="text-gray-600">${esc(row.warehouse_name)} — التعبئة: ${pk} قطعة/كارتون</div>
      <div class="text-gray-800">الرصيد: <b>${fmtNum(row.balance)}</b> كارتون${row.pieces_remaining != null ? ` <span class="text-xs text-orange-600">(${fmtNum(row.pieces_remaining)} قطعة)</span>` : ''}</div>
    </div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">عدد الكراتين *</label>
      <input type="number" min="1" step="1" value="1" data-n class="${inputCls} ${noSpin}" dir="ltr"></div>
    <p class="text-xs text-gray-500">${open ? 'ينقص عدد الكراتين ويزيد القطع المفتوحة بنفس العدد × التعبئة.' : 'تنقص القطع المفتوحة (العدد × التعبئة) ويزيد عدد الكراتين.'}</p>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظة</label><input type="text" data-note class="${inputCls}"></div>
    <div class="flex justify-end gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', open ? 'فك كارتون' : 'إغلاق كارتون', 'type="submit" data-save')}</div>`;
  const m = twModal({ title: open ? '📦 فك كارتون' : '📦 إغلاق كارتون', body: form });
  form.querySelector('[data-cancel]').addEventListener('click', () => m.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = Math.floor(Number(form.querySelector('[data-n]').value) || 0);
    if (n <= 0) { toast('عدد الكراتين غير صحيح', 'err'); return; }
    const save = form.querySelector('[data-save]');
    busy(save, true);
    try {
      await api.post(open ? '/api/inventory/open-carton' : '/api/inventory/close-carton', {
        product_id: row.product_id, warehouse_id: row.warehouse_id, cartons: n, note: form.querySelector('[data-note]').value.trim() || undefined,
      });
      toast(open ? `تم فك ${n} كارتون` : `تم إغلاق ${n} كارتون`, 'ok');
      m.close();
      if (onSaved) onSaved();
    } catch (_) {
      busy(save, false);
    }
  });
  return m;
}
