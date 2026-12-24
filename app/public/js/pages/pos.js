// © 2026 Lava Tools — MIT License (see LICENSE)
// نقطة البيع — الصفحة الرئيسية للبرنامج:
// الزبائن ⇐ حساب الزبون ⇐ الفاتورة، وكل القوائم، سجل السماحات، سجل التعديلات
import { api } from '../api.js';
import {
  esc, icon, toast, confirmBox, debounce,
} from '../ui.js';
import { bindProvinceInput, resolveProvince } from '../common.js';

const STATUS = { ARRIVED: ['مباعة'], CANCELLED: ['ملغاة'] };

let WALKIN = 0; // زبون البيع النقدي السريع
const MEM = { search: '', filter: 'all' };

export const render = (el, ctx) => createPos().render(el, ctx); // eslint-disable-line no-use-before-define

// نقطة البيع بحالتها كاملة: الصفحة الرئيسية نسخة، وكل تبويب (زبون / بيع نقدي) نسخة مستقلة لا تؤثر على غيرها
export function createPos() {
let S = null;
let INV = null; // الفاتورة المفتوحة

// ───────────── أدوات ─────────────
const fmtA = (n) => new Intl.NumberFormat('en-US').format(Number(n) || 0);
// مبالغ الدولار بالسنت، وسعر القطعة الصغيرة (أقل من دولار) بثلاث مراتب
const r2 = (n) => Math.round((Number(n) || 0) * 100 * (1 + 1e-12)) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000 * (1 + 1e-12)) / 1000;
const unitUsd = (v) => (v < 1 ? r3(v) : r2(v));
const amt = (n, cur) => (cur === 'USD' ? `${fmtA(r2(n))}$` : fmtA(n)); // الدينار بلا رمز داخل الجداول
const money = (n, cur) => (cur === 'USD' ? `${fmtA(r2(n))}$` : `${fmtA(n)} د.ع`);
// الذمتان معاً: الدولار يظهر فقط إن وُجد، والدينار يُخفى إن كان صفراً والدولار موجوداً
const both = (iqd, usd, join = ' و ') => [Number(iqd) || !Number(usd) ? money(iqd, 'IQD') : '', Number(usd) ? money(usd, 'USD') : ''].filter(Boolean).join(join);
const curOf = (p) => (p.debt_currency === 'USD' ? 'USD' : 'IQD'); // ذمة الدفعة
const paidAmt = (p) => Number(curOf(p) === 'USD' ? p.debt_amount : p.amount_iqd) || 0; // ما خفّضته من ذمتها
const usdRateNow = () => Number(S.ctx.state.settings.usd_rate) || 1500;
const cashMsg = (r) => [[r.cash_iqd, 'IQD'], [r.cash_usd, 'USD']].filter(([v]) => v)
  .map(([v, c]) => (v > 0 ? ` — دخل الصندوق ${money(v, c)}` : ` — رجع ${money(-v, c)} من الصندوق`)).join('');
const toDate = (s) => new Date(String(s || '').replace(' ', 'T'));
const fDate = (s) => (s ? toDate(s).toLocaleDateString('en-GB') : '');
const fTime = (s) => (s ? toDate(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
const enDigits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
const spin = (cls = 'w-4 h-4') => icon('loader-2', `${cls} animate-spin`);

const BTN = {
  primary: 'bg-primary-600 text-white hover:bg-primary-700 focus:ring-primary-500',
  secondary: 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 focus:ring-primary-500',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500',
};
function btn(variant, cls, inner, attrs = '') {
  return `<button type="button" class="inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${BTN[variant]} px-4 py-2 text-sm ${cls}" ${attrs}>${inner}</button>`;
}

// نافذة منبثقة بنفس شكل Modal البرنامج الحالي
const SIZES = {
  sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl',
};
function pmodal({
  title, body, size = 'md', onClose,
}) {
  const root = document.getElementById('modals');
  const wrap = document.createElement('div');
  wrap.className = 'pos-modal-root';
  wrap.innerHTML = `<div class="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black bg-opacity-50" data-ov>
    <div class="bg-white shadow-xl w-full h-[100dvh] max-h-[100dvh] sm:h-auto sm:rounded-xl sm:max-h-[90vh] overflow-hidden flex flex-col ${SIZES[size] || SIZES.md}" role="dialog" aria-modal="true">
      <div class="flex items-center justify-between px-6 py-4 border-b border-gray-200">
        <h2 class="text-lg font-semibold text-gray-900">${esc(title)}</h2>
        <button type="button" data-mx class="p-2 -m-2 rounded-lg hover:bg-gray-100 transition-colors mr-auto" aria-label="إغلاق">${icon('x', 'w-5 h-5 text-gray-500')}</button>
      </div>
      <div class="modal-content flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6" data-mb>${body}</div>
    </div></div>`;
  let closed = false;
  const onKey = (e) => { if (e.key === 'Escape' && root.lastElementChild === wrap) close(); }; // eslint-disable-line no-use-before-define
  function close() {
    if (closed) return;
    closed = true;
    wrap.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  }
  document.addEventListener('keydown', onKey);
  wrap.querySelector('[data-mx]').addEventListener('click', close);
  wrap.querySelector('[data-ov]').addEventListener('click', (e) => { if (e.target === e.currentTarget) close(); });
  root.appendChild(wrap);
  const f = wrap.querySelector('[autofocus]');
  if (f) setTimeout(() => f.focus(), 30);
  const cancel = wrap.querySelector('[data-cancel]');
  if (cancel) cancel.addEventListener('click', close);
  return { el: wrap, body: wrap.querySelector('[data-mb]'), close };
}

function setBusy(b, busy, label) {
  if (!b) return;
  if (busy) { b.dataset.lbl = b.innerHTML; b.disabled = true; b.innerHTML = `${spin()}${label ? esc(label) : ''}`; } else { b.disabled = false; if (b.dataset.lbl) b.innerHTML = b.dataset.lbl; }
}

// ───────────── الدخول للصفحة ─────────────
async function render(el, ctx) { // eslint-disable-line no-shadow
  S = {
    el, ctx, cid: null, acc: null, visible: 10,
  };
  INV = null;
  const p = ctx.parts[0];
  const draft = ctx.tab && ctx.tab.draft;
  if (p === 'cash') { await quickSale(); if (INV && draft) await restoreDraft(draft); return !!INV; }
  if (p === 'all') return allInvoicesStage();
  if (p === 'waivers') return waiversStage();
  if (p === 'audit') return ctx.can('admin') ? auditStage() : ctx.navigate('pos');
  if (p) { await accountStage(Number(p)); return !!S.acc && (!draft || restoreDraft(draft)); }
  return customersStage();
}

// ═════════════ المرحلة 1: الزبائن ═════════════
function customersStage() {
  const isAdmin = S.ctx.can('admin');
  const big = 'flex items-center gap-2 px-4 py-3 text-white rounded-xl font-bold transition-colors';
  S.el.innerHTML = `<div class="pos-root min-h-screen bg-slate-50">
    <div class="bg-white border-b shadow-sm sticky top-0 z-10 pos-sticky">
      <div class="flex flex-wrap items-center gap-3 p-3 max-w-7xl mx-auto">
        <div class="w-10 h-10 bg-primary-600 rounded-lg flex items-center justify-center flex-shrink-0">${icon('users', 'w-5 h-5 text-white')}</div>
        <div class="flex-1 relative" style="min-width:16rem">
          ${icon('search', 'absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400')}
          <input type="text" data-csearch value="${esc(MEM.search)}" placeholder="ابحث عن زبون بالاسم أو الهاتف..."
            class="w-full pr-10 pl-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-base focus:bg-white focus:border-primary-400 focus:ring-2 focus:ring-primary-100 transition-all">
        </div>
        <div class="flex items-center gap-1 bg-slate-100 rounded-xl p-1 flex-shrink-0">
          ${[['all', 'كل الزبائن'], ['due', 'المدينون'], ['late', 'المتأخرون']].map(([k, l]) => `<button type="button" data-ch="${k}" class="px-3 py-2 rounded-lg text-sm font-bold transition-colors">${l}</button>`).join('')}
        </div>
        <button type="button" data-quick class="${big} bg-primary-600 hover:bg-primary-700">${icon('shopping-cart', 'w-5 h-5')}<span>بيع نقدي</span></button>
        <button type="button" data-add class="${big} bg-emerald-600 hover:bg-emerald-700">${icon('plus', 'w-5 h-5')}<span>زبون جديد</span></button>
        <button type="button" data-go="all" class="${big} bg-purple-600 hover:bg-purple-700">${icon('file-text', 'w-5 h-5')}<span>كل القوائم</span></button>
        <button type="button" data-go="waivers" class="${big} bg-pink-600 hover:bg-pink-700"><span>🤝</span><span>السماحات</span></button>
        ${isAdmin ? `<button type="button" data-go="audit" class="${big} bg-slate-600 hover:bg-slate-700"><span>📋</span><span>سجل التعديلات</span></button>` : ''}
        <div class="text-left flex-shrink-0 px-3 py-1.5 rounded-xl bg-red-50 border border-red-200">
          <div class="text-xs text-red-500" data-debtn>الديون</div>
          <div class="font-bold text-red-600" data-debt>0</div>
          <div class="font-bold text-red-600 text-xs" data-debtusd></div>
        </div>
        <div class="text-left flex-shrink-0">
          <div class="text-xs text-slate-400 flex items-center gap-1 justify-end"><span data-cload></span><span>الزبائن</span></div>
          <div class="font-bold text-primary-600" data-ccount>0</div>
        </div>
      </div>
    </div>
    <div class="p-3 max-w-7xl mx-auto">
      <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2" data-grid></div>
      <div data-cempty></div>
    </div>
  </div>`;
  const $ = (s) => S.el.querySelector(s);
  const paintCh = () => S.el.querySelectorAll('[data-ch]').forEach((b) => {
    const on = b.dataset.ch === MEM.filter;
    b.className = `px-3 py-2 rounded-lg text-sm font-bold transition-colors ${on ? 'bg-white text-primary-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`;
  });
  paintCh();
  let seq = 0;
  let list = [];
  const load = async () => {
    const my = ++seq;
    if (!$('[data-cload]')) return;
    $('[data-cload]').innerHTML = spin('w-3 h-3 text-primary-400');
    if (!list.length) $('[data-cempty]').innerHTML = '<div class="flex flex-col items-center justify-center py-16 text-slate-400">'
      + `${spin('w-12 h-12 mb-3 text-primary-400')}<p class="text-sm">جاري تحميل الزبائن...</p></div>`;
    let d;
    try {
      d = await api.get(`/api/pos/customers?filter=${MEM.filter}&limit=${MEM.filter === 'all' ? 60 : 300}${MEM.search ? `&search=${encodeURIComponent(MEM.search)}` : ''}`);
    } catch (_) { if (my === seq && $('[data-cload]')) $('[data-cload]').innerHTML = ''; return; }
    if (my !== seq || !$('[data-grid]')) return;
    list = d.rows;
    $('[data-cload]').innerHTML = '';
    $('[data-ccount]').textContent = fmtA(d.total);
    $('[data-debt]').textContent = fmtA(d.debt.total);
    $('[data-debtusd]').textContent = d.debt.total_usd ? money(d.debt.total_usd, 'USD') : '';
    $('[data-debtn]').textContent = `الديون (${fmtA(d.debt.count)})`;
    WALKIN = d.walkin_id;
    $('[data-grid]').innerHTML = list.map(cardHtml).join('');
    $('[data-cempty]').innerHTML = list.length ? '' : `<div class="flex flex-col items-center justify-center py-16 text-slate-400">
      ${icon('alert-circle', 'w-16 h-16 mb-3 opacity-50')}${MEM.search ? '<p class="text-lg font-medium">لا يوجد زبون بهذا الاسم</p><p class="text-sm">جرب البحث بكلمة أخرى</p>' : `<p class="text-lg font-medium">${{ due: 'لا يوجد مدينون', late: 'لا يوجد متأخرون' }[MEM.filter] || 'لا يوجد زبائن'}</p>`}</div>`;
  };
  const search = $('[data-csearch]');
  search.addEventListener('input', debounce(() => { if (!search.isConnected) return; MEM.search = search.value.trim(); load(); }, 300));
  S.el.querySelectorAll('[data-ch]').forEach((b) => b.addEventListener('click', () => { MEM.filter = b.dataset.ch; paintCh(); load(); }));
  $('[data-add]').addEventListener('click', addCustomerModal);
  $('[data-quick]').addEventListener('click', () => S.ctx.navigate('pos/cash'));
  S.el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => S.ctx.navigate(`pos/${b.dataset.go}`)));
  $('[data-grid]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cid]');
    if (b) S.ctx.navigate(`pos/${b.dataset.cid}`);
  });
  search.focus();
  load();
}

// قرار الدين: نصيحة من تعامل الزبون السابق، لا تمنع البيع
const CREDIT = {
  YES: ['يستحق الدين', 'bg-emerald-500 text-white', 'bg-emerald-100 text-emerald-700'], CAUTION: ['دين بحذر', 'bg-amber-500 text-white', 'bg-amber-100 text-amber-700'],
  NO: ['لا يستحق الدين', 'bg-red-600 text-white', 'bg-red-100 text-red-700'], NEW: ['زبون جديد', 'bg-slate-600 text-white', 'bg-slate-100 text-slate-600'],
};
const creditFacts = (k) => [k.late_days ? `متأخر ${fmtA(k.late_days)} يوم` : '', k.pay_days === null ? '' : k.pay_days ? `يسدد خلال ${fmtA(k.pay_days)} يوم` : 'يسدد بنفس اليوم'].filter(Boolean).join(' · ') || 'لا يوجد تعامل كافٍ';
const creditBox = (k) => (k ? `<div class="px-5 py-2 rounded-xl ${CREDIT[k.verdict][1]}" data-credit="${k.verdict}" title="يُحسب من سرعة التسديد والتأخير وحجم الدين مقابل الشراء ومدة التعامل">
          <div class="text-[10px] opacity-80">${creditFacts(k)}</div>
          <div class="text-xl font-black">${CREDIT[k.verdict][0]}</div>
        </div>` : '');
const creditChip = (k) => (k && k.verdict !== 'NEW' ? `<div class="mt-1 rounded text-[10px] font-bold text-center ${CREDIT[k.verdict][2]}" data-credit="${k.verdict}">${CREDIT[k.verdict][0]}${k.late_days ? `<br>متأخر ${fmtA(k.late_days)} يوم` : ''}</div>` : '');

function cardHtml(c) {
  const balance = Number(c.balance_iqd) || 0;
  const usd = Number(c.balance_usd) || 0;
  const owes = balance > 0 || usd > 0;
  const badge = balance > 0 ? (balance >= 1000 ? `${Math.round(balance / 1000)}K` : balance) : usd > 0 ? `${fmtA(Math.round(usd))}$` : '✓';
  const unprep = Number(c.unprepared_count) || 0;
  return `<button type="button" data-cid="${c.id}" class="bg-white rounded-xl p-3 border border-slate-200 hover:border-primary-400 hover:shadow-md transition-all active:scale-[0.97] group">
    <div class="relative w-12 h-12 mx-auto mb-2">
      <div class="w-12 h-12 rounded-full flex items-center justify-center shadow-md group-hover:shadow-lg transition-shadow ${owes ? 'bg-gradient-to-br from-red-500 to-red-600' : 'bg-gradient-to-br from-primary-500 to-primary-600'}">
        <span class="text-lg font-black text-white">${esc((c.name || '?').charAt(0))}</span>
      </div>
      ${balance !== 0 || usd !== 0 ? `<div class="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full text-[10px] font-bold flex items-center justify-center ${owes ? 'bg-red-100 text-red-700 border border-red-300' : 'bg-green-100 text-green-700 border border-green-300'}">${badge}</div>` : ''}
      ${unprep > 0 ? `<div title="فواتير غير مجهّزة: ${unprep}" class="absolute -top-1 -left-1 min-w-[20px] h-5 px-1 rounded-full text-[10px] font-bold flex items-center justify-center bg-blue-500 text-white border border-blue-600 shadow-sm">${unprep}</div>` : ''}
    </div>
    <div class="font-semibold text-slate-800 text-sm text-center truncate">${esc(c.name || 'بدون اسم')}</div>
    <div class="text-xs text-slate-400 text-center font-mono truncate">${c.id === WALKIN ? 'بيع مباشر' : esc(c.phone || '---')}</div>
    ${balance > 0 ? `<div class="text-[10px] text-red-600 text-center font-bold mt-0.5">${balance.toLocaleString('en-GB')} د.ع</div>` : ''}
    ${usd > 0 ? `<div class="text-[10px] text-red-600 text-center font-bold mt-0.5">${money(usd, 'USD')}</div>` : ''}
    ${creditChip(c.credit)}
    ${c.last_invoice_at ? `<div class="mt-1 pt-1 border-t border-slate-100 text-center" data-last><div class="text-[10px] text-slate-400">آخر قائمة ${fDate(c.last_invoice_at)}</div><div class="text-xs font-bold text-slate-700">${amt(c.last_invoice_total, c.last_invoice_currency)}</div></div>` : ''}
  </button>`;
}

function addCustomerModal() {
  const inp = 'w-full px-4 py-3 border border-slate-200 rounded-xl focus:border-primary-500 focus:ring-2 focus:ring-primary-100';
  const m = pmodal({
    title: 'إضافة زبون جديد',
    body: `<div class="space-y-4">
      <div><label class="block font-semibold text-slate-700 mb-2">اسم الزبون *</label><input type="text" data-n autofocus class="${inp}" placeholder="أدخل اسم الزبون"></div>
      <div><label class="block font-semibold text-slate-700 mb-2">رقم الهاتف * (11 رقم)</label>
        <input type="tel" data-p dir="ltr" class="w-full px-4 py-3 border rounded-xl focus:ring-2 border-slate-200 focus:border-primary-500 focus:ring-primary-100" placeholder="07xxxxxxxxx">
        <div data-pmsg></div></div>
      <div><label class="block font-semibold text-slate-700 mb-2">المحافظة</label><div class="relative"><input type="text" data-pv class="${inp}" placeholder="اكتب أو اختر: بغداد، نينوى، البصرة..."></div></div>
      <div><label class="block font-semibold text-slate-700 mb-2">المنطقة</label><input type="text" data-a class="${inp}" placeholder="مثال: الجزائر، السكر، الزهور..."></div>
      <div class="flex gap-2 pt-2">${btn('secondary', 'flex-1 py-3', 'إلغاء', 'data-cancel')}${btn('primary', 'flex-1 py-3 font-bold', `${icon('plus', 'w-4 h-4 ml-1')}إضافة`, 'data-ok disabled')}</div>
    </div>`,
  });
  const $ = (s) => m.el.querySelector(s);
  bindProvinceInput($('[data-pv]'), { up: true });
  const st = { status: 'idle', name: '' };
  let timer = null;
  const paint = () => {
    const ph = $('[data-p]').value;
    const msg = $('[data-pmsg]');
    $('[data-p]').className = `w-full px-4 py-3 border rounded-xl focus:ring-2 ${st.status === 'exists' ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : 'border-slate-200 focus:border-primary-500 focus:ring-primary-100'}`;
    if (ph && ph.length !== 11) msg.innerHTML = `<p class="text-red-500 text-sm mt-1">يجب أن يكون 11 رقم (${ph.length}/11)</p>`;
    else if (ph.length === 11 && st.status === 'checking') msg.innerHTML = '<p class="text-slate-500 text-sm mt-1">جاري فحص الرقم...</p>';
    else if (ph.length === 11 && st.status === 'exists') msg.innerHTML = `<p class="text-red-600 text-sm mt-1 font-semibold">⚠ هذا الرقم مسجل مسبقاً لـ ${esc(st.name)}</p>`;
    else if (ph.length === 11 && st.status === 'available') msg.innerHTML = '<p class="text-emerald-600 text-sm mt-1">✓ الرقم متاح</p>';
    else msg.innerHTML = '';
    $('[data-ok]').disabled = !$('[data-n]').value.trim() || ph.length !== 11 || st.status === 'exists' || st.status === 'checking';
  };
  $('[data-n]').addEventListener('input', paint);
  $('[data-p]').addEventListener('input', (e) => {
    const v = enDigits(e.target.value).replace(/\D/g, '').slice(0, 11);
    if (v !== e.target.value) e.target.value = v;
    clearTimeout(timer);
    if (v.length !== 11) { st.status = 'idle'; paint(); return; }
    st.status = 'checking';
    paint();
    timer = setTimeout(async () => {
      try {
        const r = await api.get(`/api/customers/lookup?phone=${v}`, { quiet: true });
        if ($('[data-p]').value !== v) return;
        if (r.customer) { st.status = 'exists'; st.name = r.customer.name || 'بدون اسم'; } else st.status = 'available';
      } catch (_) { st.status = 'available'; }
      paint();
    }, 400);
  });
  $('[data-ok]').addEventListener('click', async () => {
    const pvText = $('[data-pv]').value.trim();
    const province = resolveProvince(pvText);
    if (pvText && !province) { toast('اختر المحافظة من القائمة', 'err'); $('[data-pv]').focus(); return; }
    const b = $('[data-ok]');
    setBusy(b, true);
    try {
      const r = await api.post('/api/customers', {
        province: province || null,
        name: $('[data-n]').value.trim(), phone: $('[data-p]').value, city: $('[data-a]').value.trim() || null, channel: 'offline',
      });
      toast('✓ تم إضافة الزبون', 'ok');
      m.close();
      S.ctx.navigate(`pos/${r.id}`);
    } catch (_) { setBusy(b, false); }
  });
}

// ═════════════ بيع نقدي سريع (بلا زبون): فاتورة مباشرة، وبعد الحفظ تُفتح فاتورة جديدة ═════════════
async function quickSale() {
  if (!WALKIN) {
    try { WALKIN = (await api.get('/api/pos/customers?limit=1')).walkin_id; } catch (_) { return; }
  }
  S.cid = WALKIN;
  try { S.acc = await api.get(`/api/pos/customers/${WALKIN}/account?brief=1`); } catch (_) { return; }
  await openInvoice(null);
  if (!INV) return;
  INV.quick = true;
  lastSaleBox();
}
function lastSaleBox() {
  const last = S.acc.invoices.find((g) => !g.cancelled);
  const box = S.el.querySelector('[data-lastsale]');
  if (!last || !box) return;
  box.innerHTML = `<span class="text-gray-500">آخر بيع: <b>${amt(last.total, last.currency)}</b> (#${esc(last.order_code)})</span>
    <button type="button" data-lsp class="px-2 py-1 bg-blue-50 text-blue-600 rounded hover:bg-blue-100" title="طباعة آخر فاتورة">${icon('printer', 'w-4 h-4')}</button>
    <button type="button" data-lse class="px-2 py-1 bg-emerald-50 text-emerald-600 rounded hover:bg-emerald-100" title="تعديل آخر فاتورة">${icon('edit-2', 'w-4 h-4')}</button>
    <button type="button" data-lsa class="px-2 py-1 bg-slate-100 text-slate-600 rounded hover:bg-slate-200">كل المبيعات النقدية</button>`;
  box.querySelector('[data-lsp]').addEventListener('click', () => printInvoiceGroup(last, S.acc.customer));
  box.querySelector('[data-lse]').addEventListener('click', async () => { if (await leaveOk('تعديل آخر فاتورة')) { await openInvoice(last); if (INV) INV.quick = true; } });
  box.querySelector('[data-lsa]').addEventListener('click', () => { if (!S.ctx.tab) INV = null; S.ctx.navigate(`pos/${WALKIN}`); });
}

// ═════════════ المرحلة 2: حساب الزبون ═════════════
async function accountStage(id) {
  if (S.cid !== id) { S.visible = 10; S.cid = id; }
  if (!S.acc) {
    S.el.innerHTML = `<div class="pos-root"><div class="pos-full flex items-center justify-center bg-slate-50">${spin('w-10 h-10 text-primary-500')}</div></div>`;
  }
  try {
    S.acc = await api.get(`/api/pos/customers/${id}/account`);
  } catch (e) {
    S.el.innerHTML = `<div class="pos-root"><div class="p-6"><div class="alert red">تعذّر فتح حساب الزبون: ${esc(e.message)}</div></div></div>`;
    return;
  }
  renderAccount();
}

// «الرصيد السابق» لكل فاتورة = رصيد الزبون لحظة قبل إنشائها (مربوط بالرصيد الحالي)، من ذمة عملتها فقط
function prevBalances(groups, payments, c) {
  const of = (cur, bal) => prevOf(groups.filter((g) => g.currency === cur), payments.filter((p) => curOf(p) === cur), bal); // eslint-disable-line no-use-before-define
  return new Map([...of('IQD', c.balance_iqd), ...of('USD', c.balance_usd)]);
}
function prevOf(groups, payments, balance) {
  const ev = [];
  groups.forEach((g) => ev.push({
    t: String(g.created_at), d: Number(g.total) || 0, cart: g.cart_id, inv: 1,
  }));
  payments.forEach((p) => ev.push({ t: String(p.at), d: -paidAmt(p), inv: 0 }));
  ev.sort((a, b) => a.t.localeCompare(b.t) || b.inv - a.inv);
  let acc = 0;
  const rel = new Map();
  for (const e of ev) { if (e.inv) rel.set(e.cart, acc); acc += e.d; }
  const off = (Number(balance) || 0) - acc;
  const out = new Map();
  rel.forEach((v, k) => out.set(k, v + off));
  return out;
}

function renderAccount() {
  const d = S.acc;
  const c = d.customer;
  if (S.ctx.tab) S.ctx.tab.title(d.walkin ? 'المبيعات النقدية' : c.name || 'بدون اسم');
  const bal = Number(c.balance_iqd) || 0;
  const balUsd = Number(c.balance_usd) || 0;
  const owes = bal > 0 || balUsd > 0;
  const isAdmin = S.ctx.can('admin');
  const groups = d.invoices.filter((g) => !g.cancelled);
  const prev = prevBalances(groups, d.payments, c);
  const balBox = (v, cur, label) => `<div class="px-5 py-2 rounded-xl ${v > 0 ? 'bg-red-500' : 'bg-emerald-500'} text-white" data-bal="${cur}">
          <div class="text-[10px] opacity-80">${label}</div>
          <div class="text-xl font-black">${fmtA(v)} <span class="text-sm font-normal">${cur === 'USD' ? '$' : 'د.ع'}</span></div>
        </div>`;
  // ذمة الدولار تظهر لمن تعامل بالدولار فقط
  const hasUsd = balUsd !== 0 || groups.some((g) => g.currency === 'USD') || d.payments.some((p) => curOf(p) === 'USD');
  const loc = [c.province, c.city].filter(Boolean).join(' - ');
  const th = (t, center) => `<th class="px-3 py-2 ${center ? 'text-center' : 'text-right'} text-slate-600">${t}</th>`;
  const rowsHtml = groups.slice(0, S.visible).map((g) => {
    const live = g.lines.filter((l) => l.status !== 'CANCELLED');
    const cartons = live.reduce((s, l) => s + (l.is_piece_sale ? 0 : Number(l.qty || 0)), 0);
    const pieces = live.reduce((s, l) => s + (l.is_piece_sale ? Number(l.total_pieces || 0) : 0), 0);
    const paid = g.status === 'PAID';
    const names = [...live].sort((a, b) => a.order_code - b.order_code).map((l) => l.product_name);
    const updated = g.updated_at && String(g.updated_at) > String(g.created_at);
    return `<tr data-cart="${esc(g.cart_id)}" class="border-b hover:bg-slate-50 ${paid ? '' : 'bg-red-50/30'} cursor-pointer">
      <td class="px-3 py-2 text-slate-700 text-sm font-mono">${esc(g.order_code)}</td>
      <td class="px-3 py-2 text-slate-500 text-sm whitespace-nowrap"><div>${fDate(g.created_at)}</div><div class="text-xs text-slate-400">${fTime(g.created_at)}</div></td>
      <td class="px-3 py-2 text-sm whitespace-nowrap">${updated ? `<div class="text-amber-700">${fDate(g.updated_at)}</div><div class="text-xs text-amber-500">${fTime(g.updated_at)}</div>` : '<span class="text-slate-300 text-xs">-</span>'}</td>
      <td class="px-3 py-2 text-slate-700 text-sm" title="${esc((g.creators || []).join('، '))}">${esc(g.created_by_name || '-')}${(g.creators || []).length > 1 ? `<span class="text-xs text-slate-400 mr-1">+${g.creators.length - 1}</span>` : ''}</td>
      <td class="px-3 py-2"><div class="text-slate-800 font-medium truncate max-w-xs" title="${esc(names.join('، '))}">${esc(names.slice(0, 2).join('، '))}${names.length > 2 ? ` +${names.length - 2}` : ''}</div></td>
      <td class="px-3 py-2 text-right">${g.note ? `<span class="text-xs text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded truncate max-w-[120px] inline-block" title="${esc(g.note)}">${esc(g.note)}</span>` : '<span class="text-slate-300 text-xs">-</span>'}</td>
      <td class="px-3 py-2 text-center font-semibold">${cartons > 0 ? `<bdi>${cartons}</bdi>` : ''}${cartons > 0 && pieces > 0 ? '<span class="text-gray-400 mx-0.5">+</span>' : ''}${pieces > 0 ? `<bdi class="text-orange-600 text-xs">${pieces}ق</bdi>` : ''}${!cartons && !pieces ? '<span>0</span>' : ''}</td>
      <td class="px-3 py-2 text-center font-bold text-primary-600">${amt(g.total, g.currency)}</td>
      <td class="px-3 py-2 text-center whitespace-nowrap"><span class="text-slate-600">${amt(prev.get(g.cart_id) ?? 0, g.currency)}</span></td>
      <td class="px-3 py-2 text-center whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-xs font-bold ${paid ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">${paid ? '✓ مدفوع' : '○ مستحق'}</span></td>
      <td class="px-3 py-2 text-center"><button type="button" data-act="prep" title="${g.is_prepared ? 'تم التجهيز — اضغط للتراجع' : 'اضغط لتأشير «تم التجهيز»'}"
        class="inline-flex items-center justify-center w-7 h-7 rounded-full text-sm font-bold transition-colors ${g.is_prepared ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}">${g.is_prepared ? '✓' : '○'}</button></td>
      <td class="px-3 py-2 text-center"><div class="flex items-center justify-center gap-1">
        <button type="button" data-act="edit" class="p-1.5 rounded-lg transition-colors bg-emerald-50 hover:bg-emerald-100 text-emerald-600" title="تعديل الفاتورة">${icon('edit-2', 'w-4 h-4')}</button>
        <button type="button" data-act="print" class="p-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg transition-colors" title="طباعة فاتورة">${icon('printer', 'w-4 h-4')}</button>
        ${isAdmin ? `<button type="button" data-act="del" class="p-1.5 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg transition-colors" title="حذف الفاتورة">${icon('trash-2', 'w-4 h-4')}</button>` : ''}
      </div></td>
    </tr>`;
  }).join('');

  S.el.innerHTML = `<div class="pos-root"><div class="pos-full flex flex-col bg-slate-50 overflow-hidden">
    <div class="bg-white border-b shadow-sm flex-none">
      <div class="flex items-center justify-between p-3 max-w-7xl mx-auto">
        <div class="flex items-center gap-3">
          <button type="button" data-back class="w-10 h-10 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center transition-colors">${icon('chevron-left', 'w-5 h-5 text-slate-600')}</button>
          <div>
            <div class="flex items-center gap-2">
              <h1 class="text-lg font-bold text-slate-800">${esc(c.name || 'بدون اسم')}</h1>
              ${d.walkin ? '' : `<button type="button" data-editc title="تعديل الاسم والمنطقة والمحافظة" class="p-1 rounded-lg text-slate-400 hover:text-primary-600 hover:bg-primary-50 transition-colors">${icon('edit-2', 'w-4 h-4')}</button>`}
            </div>
            <p class="text-slate-400 text-sm font-mono">${d.walkin ? 'بيع مباشر — نقدي' : `${esc(c.phone || '---')}${c.phone2 ? ` · ${esc(c.phone2)}` : ''}`}</p>
            ${loc ? `<p class="text-slate-400 text-xs">📍 ${esc(loc)}</p>` : ''}
            ${c.notes ? `<p class="text-amber-700 text-xs" data-cnote>📝 ${esc(c.notes)}</p>` : ''}
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 justify-end">${creditBox(d.credit)}${balBox(bal, 'IQD', hasUsd ? 'ذمة الدينار' : 'الرصيد المستحق')}${hasUsd ? balBox(balUsd, 'USD', 'ذمة الدولار') : ''}</div>
      </div>
    </div>

    <div class="p-3 max-w-7xl mx-auto w-full flex-none">
      <div class="grid grid-cols-3 gap-2">
        <button type="button" data-new class="bg-primary-600 hover:bg-primary-700 active:bg-primary-800 text-white py-4 rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg shadow-primary-200 transition-colors">${icon('file-text', 'w-5 h-5')}<span>فاتورة جديدة</span></button>
        <button type="button" data-stmt class="bg-white hover:bg-slate-50 text-slate-700 py-4 rounded-xl font-bold border border-slate-200 flex items-center justify-center gap-2 transition-colors">${icon('receipt', 'w-5 h-5')}<span>كشف</span></button>
        <button type="button" data-pays class="bg-purple-50 hover:bg-purple-100 text-purple-700 py-4 rounded-xl font-bold border border-purple-200 flex items-center justify-center gap-2 transition-colors">${icon('history', 'w-5 h-5')}<span>الدفعات</span></button>
      </div>
      <div class="grid grid-cols-3 gap-2 mt-2">
        <button type="button" data-pay class="col-span-2 py-5 rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg transition-colors text-lg ${owes ? 'bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white shadow-emerald-200' : 'bg-gray-300 text-gray-500 cursor-not-allowed shadow-none'}">${icon('credit-card', 'w-6 h-6')}<span>تسديد</span></button>
        <button type="button" data-waive class="bg-orange-50 hover:bg-orange-100 text-orange-700 py-5 rounded-xl font-bold border border-orange-200 flex items-center justify-center gap-2 transition-colors">${icon('x-circle', 'w-5 h-5')}<span>سماح</span></button>
      </div>
    </div>

    <div data-ascroll class="flex-1 min-h-0 overflow-y-auto px-3 pb-3">
      <div class="max-w-7xl mx-auto bg-white rounded-xl shadow-sm overflow-hidden border border-slate-200">
        <div class="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <div class="flex items-center gap-2">${icon('history', 'w-5 h-5 text-primary-500')}<h2 class="font-bold text-slate-800">سجل الفواتير</h2></div>
          <span class="text-sm bg-slate-100 text-slate-600 px-3 py-1 rounded-full font-medium">${groups.length} فاتورة</span>
        </div>
        ${groups.length === 0 ? `<div class="flex flex-col items-center justify-center py-16 text-slate-300">${icon('receipt', 'w-16 h-16 mb-3')}<p class="text-slate-500 font-medium">لا توجد فواتير سابقة</p></div>` : `
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead class="bg-slate-50 border-b"><tr>
            ${th('رقم الفاتورة')}${th('تاريخ الإنشاء')}${th('آخر تعديل')}${th('المنشئ')}${th('الأصناف')}${th('ملاحظة')}
            ${th('الكمية', 1)}${th('المبلغ', 1)}${th('الرصيد السابق', 1)}${th('الحالة', 1)}${th('تم التجهيز', 1)}${th('تعديل', 1)}
          </tr></thead>
          <tbody data-tbody>${rowsHtml}</tbody>
        </table></div>
        ${groups.length > S.visible ? `<button type="button" data-more class="w-full py-3 text-sm text-primary-600 hover:bg-primary-50 font-medium border-t">عرض المزيد (${groups.length - S.visible} فاتورة متبقية)</button>` : ''}`}
      </div>
    </div>
  </div></div>`;

  const $ = (s) => S.el.querySelector(s);
  $('[data-back]').addEventListener('click', () => S.ctx.navigate('pos'));
  $('[data-editc]')?.addEventListener('click', editCustomerModal);
  $('[data-new]').addEventListener('click', () => openInvoice(null));
  $('[data-stmt]').addEventListener('click', () => printStatement(c, groups));
  $('[data-pays]').addEventListener('click', paymentsModal);
  $('[data-pay]').addEventListener('click', paymentModal);
  $('[data-waive]').addEventListener('click', waiverModal);
  const more = $('[data-more]');
  if (more) more.addEventListener('click', () => { S.visible += 10; renderAccount(); });
  const tb = $('[data-tbody]');
  if (tb) {
    tb.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-cart]');
      if (!tr) return;
      const g = groups.find((x) => x.cart_id === tr.dataset.cart);
      if (!g) return;
      const a = e.target.closest('[data-act]');
      const act = a ? a.dataset.act : 'edit';
      if (act === 'edit') openInvoice(g);
      else if (act === 'print') printInvoiceGroup(g, c);
      else if (act === 'del') deleteInvoice(g);
      else if (act === 'prep') togglePrepared(g, a);
    });
  }
}

async function togglePrepared(g, b) {
  const v = !g.is_prepared;
  const paint = (on) => {
    b.textContent = on ? '✓' : '○';
    b.title = on ? 'تم التجهيز — اضغط للتراجع' : 'اضغط لتأشير «تم التجهيز»';
    b.className = `inline-flex items-center justify-center w-7 h-7 rounded-full text-sm font-bold transition-colors ${on ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'}`;
  };
  g.is_prepared = v;
  paint(v);
  try {
    await api.post(`/api/pos/invoices/${g.cart_id}/prepared`, { value: v });
  } catch (_) { g.is_prepared = !v; paint(!v); }
}

async function deleteInvoice(g) {
  const n = g.lines.filter((l) => l.status !== 'CANCELLED').length;
  if (!(await confirmBox(`هل تريد حذف هذه الفاتورة؟ (${n} أصناف - ${money(g.total, g.currency)})`, { danger: true, okLabel: 'حذف' }))) return;
  try {
    const r = await api.post(`/api/pos/invoices/${g.cart_id}/cancel`);
    toast(`✓ تم حذف الفاتورة${cashMsg(r)}`, 'ok', 4000);
    accountStage(S.cid);
  } catch (_) { /* ظهر الخطأ */ }
}

async function editCustomerModal() {
  const c = S.acc.customer;
  const inp = 'w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:border-transparent placeholder:text-gray-400 transition-all duration-200 border-gray-300 focus:ring-primary-500';
  const m = pmodal({
    title: 'تعديل بيانات الزبون',
    body: `<div class="space-y-4">
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">اسم الزبون</label><input data-n autofocus class="${inp}" value="${esc(c.name || '')}" placeholder="أدخل اسم الزبون (اختياري)"></div>
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">رقم الهاتف</label><input type="tel" dir="ltr" data-ph class="${inp}" value="${esc(c.phone || '')}"></div>
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">هاتف ثانٍ</label><input type="tel" dir="ltr" data-ph2 class="${inp}" value="${esc(c.phone2 || '')}"></div>
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">المحافظة</label><div class="relative"><input data-pv class="${inp}" value="${esc(c.province || '')}" placeholder="اكتب واختر المحافظة"></div></div>
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">المنطقة</label><input data-ct class="${inp}" value="${esc(c.city || '')}" placeholder="أدخل المنطقة"></div>
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظة</label><input data-nt class="${inp}" value="${esc(c.notes || '')}"></div>
      <div class="flex gap-2 pt-2">${btn('secondary', 'flex-1 py-3', 'إلغاء', 'data-cancel')}${btn('primary', 'flex-1 py-3 font-bold', '✓ حفظ', 'data-ok')}</div>
    </div>`,
  });
  const $ = (s) => m.el.querySelector(s);
  bindProvinceInput($('[data-pv]'));
  $('[data-ok]').addEventListener('click', async () => {
    const patch = { phone: enDigits($('[data-ph]').value), phone2: enDigits($('[data-ph2]').value), notes: $('[data-nt]').value.trim() };
    const name = $('[data-n]').value.trim();
    if (name) patch.name = name;
    if ($('[data-pv]').value.trim()) patch.province = resolveProvince($('[data-pv]').value) || $('[data-pv]').value.trim();
    if ($('[data-ct]').value.trim()) patch.city = $('[data-ct]').value.trim();
    setBusy($('[data-ok]'), true);
    try {
      await api.put(`/api/customers/${c.id}`, patch);
      toast('✓ تم تحديث بيانات الزبون', 'ok');
      m.close();
      accountStage(S.cid);
    } catch (_) { setBusy($('[data-ok]'), false); }
  });
}

// إدخال مبلغ بفواصل الآلاف (مثل البرنامج الحالي)
function bindAmount(input, onChange) {
  let raw = '';
  input.addEventListener('input', () => {
    const val = enDigits(input.value).replace(/,/g, '');
    const ok = /^\d*\.?\d*$/.test(val);
    if (!ok) { input.value = raw === '' || raw === '-' || raw.endsWith('.') ? raw : Number(raw).toLocaleString('en-US', { maximumFractionDigits: 4 }); return; }
    raw = val;
    if (val !== '' && val !== '-' && val !== '.' && val !== '-.' && !val.endsWith('.')) input.value = Number(val).toLocaleString('en-US', { maximumFractionDigits: 4 });
    onChange(raw);
  });
  return { get: () => raw, set: (v) => { raw = String(v); input.value = raw === '' || raw === '-' ? raw : Number(raw).toLocaleString('en-US', { maximumFractionDigits: 4 }); onChange(raw); } };
}

// من أي ذمة: بطاقتان، تُختار إحداهما (للتسديد والسماح)
const debtPick = (c, debt) => `<div class="grid grid-cols-2 gap-2">${[['IQD', 'ذمة الدينار', c.balance_iqd], ['USD', 'ذمة الدولار', c.balance_usd]].map(([k, label, v]) => `<button type="button" data-debt="${k}"
    class="rounded-xl p-3 text-center border-2 transition ${k === debt ? (Number(v) > 0 ? 'bg-red-500 border-red-500 text-white' : 'bg-emerald-500 border-emerald-500 text-white') : 'bg-white border-slate-200 text-slate-600'}">
    <div class="text-sm opacity-90">${label}</div><div class="text-xl font-black">${money(v, k)}</div></button>`).join('')}</div>`;
// الذمة المقترحة: التي عليها دين (الدينار أولاً)
const mainDebt = (c) => (Number(c.balance_iqd) > 0 || !(Number(c.balance_usd) > 0) ? 'IQD' : 'USD');

// التسديد: من أي ذمة، وبأي عملة يدفع. إن اختلفت العملتان يُحسب المعادل بسعر الصرف المكتوب وقتها
function paymentModal() {
  const c = S.acc.customer;
  let debt = mainDebt(c);
  let cur = debt;
  let rate = usdRateNow();
  let amount = '';
  const m = pmodal({
    title: 'تسديد دفعة',
    body: `<div class="space-y-4">
      <div data-debts></div>
      <div><label class="block text-sm text-gray-600 mb-1">يدفع بعملة</label><div class="flex gap-2">
        <button type="button" data-cur="IQD"></button><button type="button" data-cur="USD"></button>
      </div></div>
      <div data-ratebox class="hidden"><label class="block text-sm text-gray-600 mb-1">سعر الصرف الآن (دينار للدولار الواحد)</label><input type="number" data-rate value="${rate}" class="w-full px-3 py-2 border border-gray-300 rounded-lg text-center font-bold"></div>
      <div><label class="block font-semibold text-slate-700 mb-2" data-alabel></label>
        <input type="text" inputmode="decimal" data-amount autofocus class="w-full px-4 py-4 border-2 border-slate-200 rounded-xl text-2xl text-center font-black focus:border-primary-500 focus:ring-2 focus:ring-primary-100" placeholder="أدخل المبلغ"></div>
      <div data-preview></div>
      <div class="flex gap-2 pt-2">${btn('secondary', 'flex-1 py-3', 'إلغاء', 'data-cancel')}${btn('primary', 'flex-1 py-3 font-bold', '✓ تأكيد التسديد', 'data-ok disabled')}</div>
    </div>`,
  });
  const $ = (s) => m.el.querySelector(s);
  const balOf = () => Number(debt === 'USD' ? c.balance_usd : c.balance_iqd) || 0;
  // المقبوض بعملته + ما يخفّضه من الذمة بعملتها
  const calc = () => {
    const raw = Number(amount) || 0;
    const paid = cur === 'USD' ? r2(raw) : Math.floor(raw);
    if (cur === debt) return { paid, off: paid };
    return { paid, off: !(rate > 0) ? 0 : cur === 'USD' ? Math.round(paid * rate) : r2(paid / rate) };
  };
  const eq = (paid, off) => (cur === 'USD' ? `$${fmtA(paid)} × ${fmtA(rate)} = ${money(off, 'IQD')}` : `${money(paid, 'IQD')} ÷ ${fmtA(rate)} = ${money(off, 'USD')}`);
  const paint = () => {
    $('[data-debts]').innerHTML = debtPick(c, debt);
    m.el.querySelectorAll('[data-cur]').forEach((b) => {
      const on = b.dataset.cur === cur;
      b.className = `flex-1 py-2 rounded-lg font-medium text-sm transition-all ${on ? (cur === 'USD' ? 'bg-green-600 text-white' : 'bg-blue-600 text-white') : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`;
      b.textContent = b.dataset.cur === 'USD' ? '💵 دولار' : 'دينار';
    });
    const bal = balOf();
    const mixed = cur !== debt;
    $('[data-ratebox]').classList.toggle('hidden', !mixed);
    const whole = mixed && rate > 0 && bal > 0 ? ` <span class="text-xs font-normal text-slate-500">(كل الذمة ${cur === 'USD' ? money(bal / rate, 'USD') : money(Math.ceil(bal * rate), 'IQD')})</span>` : '';
    $('[data-alabel]').innerHTML = `مبلغ التسديد ${cur === 'USD' ? '($)' : '(د.ع)'}${whole}`;
    $('[data-amount]').placeholder = cur === 'USD' ? 'المبلغ بالدولار' : 'أدخل المبلغ';
    const { paid, off } = calc();
    $('[data-ok]').disabled = !(paid > 0 && off > 0);
    if (!(paid > 0)) { $('[data-preview]').innerHTML = ''; return; }
    const after = debt === 'USD' ? r2(bal - off) : bal - off;
    $('[data-preview]').innerHTML = `<div class="grid ${mixed ? 'grid-cols-2' : ''} gap-2">
      ${mixed ? `<div class="bg-green-50 rounded-xl p-3 text-center border border-green-200"><div class="text-green-700 text-sm">ينقص من ${debt === 'USD' ? 'ذمة الدولار' : 'ذمة الدينار'}</div>
        <div class="text-lg font-black text-green-800">${money(off, debt)}</div><div class="text-xs text-green-600">${eq(paid, off)}</div></div>` : ''}
      <div class="bg-emerald-50 rounded-xl p-3 text-center border border-emerald-200"><div class="text-emerald-600 text-sm">الرصيد بعد التسديد</div>
        <div class="text-xl font-black ${after < 0 ? 'text-blue-700' : 'text-emerald-700'}" data-after>${money(after, debt)}</div></div></div>`;
  };
  const inp = bindAmount($('[data-amount]'), (v) => { amount = v; paint(); });
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cur],[data-debt]');
    if (!b) return;
    if (b.dataset.debt) { debt = b.dataset.debt; cur = debt; } else cur = b.dataset.cur;
    inp.set('');
    paint();
    $('[data-amount]').focus();
  });
  $('[data-rate]').addEventListener('input', (e) => { rate = Number(e.target.value) || 0; paint(); });
  const ok = async () => {
    const { paid, off } = calc();
    if (!(paid > 0 && off > 0)) return;
    setBusy($('[data-ok]'), true);
    try {
      await api.post(`/api/pos/customers/${c.id}/payments`, {
        amount: paid,
        currency: cur,
        debt_currency: debt,
        rate: cur === 'USD' || debt === 'USD' ? rate || undefined : undefined,
        notes: `تسديد من نقطة البيع${cur !== debt ? ` (${eq(paid, off)})` : ''}`,
      });
      toast('✓ تم التسديد بنجاح', 'ok');
      m.close();
      accountStage(S.cid);
    } catch (_) { setBusy($('[data-ok]'), false); }
  };
  $('[data-ok]').addEventListener('click', ok);
  $('[data-amount]').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('[data-ok]').disabled) ok(); });
  paint();
}

// السماح: من ذمة الدينار أو الدولار، موجب أو سالب
function waiverModal() {
  const c = S.acc.customer;
  let debt = mainDebt(c);
  let amount = '';
  const m = pmodal({
    title: 'سماح / إعفاء',
    body: `<div class="space-y-4">
      <div data-debts></div>
      <div><label class="block font-semibold text-slate-700 mb-2" data-alabel></label>
        <div class="flex items-stretch gap-2">
          <button type="button" data-sign title="عكس الإشارة (موجب / سالب)" class="px-5 rounded-xl border-2 text-2xl font-black transition">±</button>
          <input type="text" inputmode="decimal" data-amount autofocus class="flex-1 min-w-0 px-4 py-4 border-2 border-slate-200 rounded-xl text-2xl text-center font-black focus:border-orange-500 focus:ring-2 focus:ring-orange-100" placeholder="أدخل المبلغ">
        </div></div>
      <div data-fullbox></div>
      <div data-preview></div>
      <div class="flex gap-2 pt-2">${btn('secondary', 'flex-1 py-3', 'إلغاء', 'data-cancel')}<span class="flex-1 flex" data-okwrap></span></div>
    </div>`,
  });
  const $ = (s) => m.el.querySelector(s);
  const inp = $('[data-amount]');
  const balOf = () => Number(debt === 'USD' ? c.balance_usd : c.balance_iqd) || 0;
  const show = () => {
    const n = Number(amount);
    inp.value = amount === '' || amount === '-' || amount.endsWith('.') ? amount : n.toLocaleString('en-US');
  };
  const paint = () => {
    const bal = balOf();
    $('[data-debts]').innerHTML = debtPick(c, debt);
    $('[data-alabel]').textContent = `مبلغ السماح ${debt === 'USD' ? '($)' : '(د.ع)'} (موجب أو سالب)`;
    $('[data-fullbox]').innerHTML = bal !== 0 ? `<button type="button" data-full class="w-full text-sm font-bold hover:underline ${bal > 0 ? 'text-orange-600' : 'text-red-600'}">${bal > 0 ? `سماح كامل (${money(bal, debt)})` : `تصفير الرصيد (${money(bal, debt)})`}</button>` : '';
    const neg = amount === '-' || Number(amount) < 0;
    $('[data-sign]').className = `px-5 rounded-xl border-2 text-2xl font-black transition ${neg ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-slate-200 text-slate-500 hover:border-red-400 hover:text-red-600'}`;
    const n = Number(amount);
    const has = amount !== '' && amount !== '-' && Number.isFinite(n) && n !== 0;
    $('[data-preview]').innerHTML = has ? `<div class="rounded-xl p-3 text-center border ${n > 0 ? 'bg-orange-50 border-orange-200' : 'bg-red-50 border-red-200'}">
      <div class="text-sm ${n > 0 ? 'text-orange-600' : 'text-red-600'}">${n > 0 ? 'الرصيد بعد السماح' : 'الرصيد بعد إلغاء السماح'}</div>
      <div class="text-xl font-black ${n > 0 ? 'text-orange-700' : 'text-red-700'}">${money(debt === 'USD' ? r2(bal - n) : bal - n, debt)}</div></div>` : '';
    $('[data-okwrap]').innerHTML = btn('primary', `flex-1 py-3 font-bold ${neg ? 'bg-red-600 hover:bg-red-700' : 'bg-orange-600 hover:bg-orange-700'}`, neg ? 'إلغاء سماح' : '✓ تأكيد السماح', `data-ok ${has ? '' : 'disabled'}`);
  };
  inp.addEventListener('input', () => {
    const rawS = enDigits(inp.value);
    const negative = /[-−–]/.test(rawS);
    let digits = rawS.replace(debt === 'USD' ? /[^\d.]/g : /\D/g, '');
    const dot = digits.indexOf('.');
    if (dot >= 0) digits = `${digits.slice(0, dot) || '0'}.${digits.slice(dot + 1).replace(/\./g, '').slice(0, 2)}`;
    if (digits === '') amount = negative ? '-' : '';
    else if (digits.endsWith('.') || /\.\d?0$/.test(digits)) amount = `${negative ? '-' : ''}${digits}`; // أثناء كتابة الكسر
    else amount = String(negative ? -Number(digits) : Number(digits));
    if (/\.\d*$/.test(amount)) inp.value = amount; else show();
    paint();
  });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const b = $('[data-ok]'); if (b && !b.disabled) b.click(); } });
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-debt],[data-sign],[data-full],[data-ok]');
    if (!b) return;
    if (b.hasAttribute('data-ok')) { ok(); return; } // eslint-disable-line no-use-before-define
    if (b.dataset.debt) { debt = b.dataset.debt; amount = ''; } else if (b.hasAttribute('data-full')) amount = String(balOf());
    else if (amount === '') amount = '-';
    else if (amount === '-') amount = '';
    else amount = String(-Number(amount));
    show();
    paint();
    inp.focus();
  });
  async function ok() {
    const v = Number(amount);
    const n = debt === 'USD' ? Math.sign(v) * r2(Math.abs(v)) : Math.floor(v);
    if (!Number.isFinite(n) || !n) return;
    setBusy($('[data-ok]'), true);
    try {
      await api.post(`/api/pos/customers/${c.id}/payments`, {
        amount: n, is_waiver: true, debt_currency: debt, notes: n > 0 ? 'سماح / إعفاء' : 'إلغاء سماح',
      });
      toast(n > 0 ? '✓ تم تسجيل السماح' : '✓ تم إلغاء السماح', 'ok');
      m.close();
      accountStage(S.cid);
    } catch (_) { setBusy($('[data-ok]'), false); }
  }
  paint();
}

function paymentsModal() {
  const c = S.acc.customer;
  const isAdmin = S.ctx.can('admin');
  const pays = S.acc.payments;
  const kind = (p) => (p.is_waiver || (p.notes && p.notes.includes('سماح')) ? 'w' : (Number(p.amount_iqd) < 0 ? 'r' : 'p'));
  const sumOf = (list, cur) => list.filter((p) => curOf(p) === cur).reduce((s, p) => s + paidAmt(p), 0);
  const sums = (list) => both(sumOf(list, 'IQD'), r2(sumOf(list, 'USD')));
  const waived = pays.filter((p) => kind(p) === 'w');
  const m = pmodal({
    title: 'سجل الدفعات والسماحات',
    size: 'lg',
    body: `<div class="space-y-4">
      ${!pays.length ? `<div class="text-center py-8 text-slate-400">${icon('credit-card', 'w-12 h-12 mx-auto mb-2 opacity-50')}<p>لا توجد دفعات مسجلة</p></div>` : `
      <div class="max-h-96 overflow-y-auto"><table class="w-full text-sm">
        <thead class="bg-slate-50 sticky top-0"><tr><th class="px-3 py-2 text-right">التاريخ</th><th class="px-3 py-2 text-right">النوع</th><th class="px-3 py-2 text-right">المبلغ</th><th class="px-3 py-2 text-right">ملاحظة</th><th class="px-3 py-2 text-center w-28">إجراءات</th></tr></thead>
        <tbody>${pays.map((p) => {
    const k = kind(p);
    // المبلغ بعملة الذمة، وبجانبه المقبوض فعلاً إن كان بعملة أخرى
    const other = p.currency !== curOf(p) ? ` <span class="text-xs font-normal text-slate-500">(${money(Math.abs(p.amount_currency), p.currency)})</span>` : '';
    return `<tr data-pid="${p.id}" class="border-b ${k === 'w' ? 'bg-pink-50/50' : k === 'r' ? 'bg-red-50/50' : ''}">
          <td class="px-3 py-2 text-slate-600">${fDate(p.at)}</td>
          <td class="px-3 py-2"><span class="px-2 py-0.5 rounded-full text-xs font-bold ${k === 'w' ? 'bg-pink-100 text-pink-700' : k === 'r' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}">${k === 'w' ? '🤝 سماح' : k === 'r' ? 'فرق فاتورة' : '💰 تسديد'}</span></td>
          <td class="px-3 py-2 font-bold ${k === 'w' ? 'text-pink-600' : k === 'r' ? 'text-red-600' : 'text-emerald-600'}" data-amt><span class="${isAdmin ? 'cursor-pointer hover:bg-yellow-100 px-1 rounded' : ''}" ${isAdmin ? 'data-edit title="اضغط للتعديل"' : ''}>${amt(Math.abs(paidAmt(p)), curOf(p))}</span>${other}</td>
          <td class="px-3 py-2 text-slate-500 text-xs">${esc(p.notes || '-')}</td>
          <td class="px-3 py-2 text-center"><div class="flex gap-1 justify-center">
            <button type="button" data-print class="text-blue-500 hover:text-blue-700 p-1" title="${k === 'w' ? 'طباعة سند سماح' : k === 'r' ? 'طباعة سند الفرق' : 'طباعة سند قبض'}">${icon('printer', 'w-4 h-4')}</button>
            ${isAdmin ? `<button type="button" data-del class="text-red-400 hover:text-red-600 p-1" title="حذف الدفعة">${icon('trash-2', 'w-4 h-4')}</button>` : ''}
          </div></td></tr>`;
  }).join('')}</tbody>
        <tfoot class="bg-slate-100">
          <tr><td class="px-3 py-2 font-bold" colspan="2">الإجمالي</td><td class="px-3 py-2 font-bold text-emerald-700">${sums(pays)}</td><td colspan="2"></td></tr>
          <tr><td class="px-3 py-2 font-bold text-pink-700" colspan="2">إجمالي السماحات</td><td class="px-3 py-2 font-bold text-pink-700">${sums(waived)}</td><td colspan="2"></td></tr>
        </tfoot></table></div>`}
      ${btn('secondary', 'w-full py-3', 'إغلاق', 'data-cancel')}
    </div>`,
  });
  m.el.addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-pid]');
    if (!tr) return;
    const p = pays.find((x) => x.id === Number(tr.dataset.pid));
    if (!p) return;
    if (e.target.closest('[data-print]')) { printPaymentReceipt(p, c); return; }
    if (e.target.closest('[data-del]')) {
      if (!(await confirmBox(`هل أنت متأكد من حذف هذه الدفعة (${money(Math.abs(Number(p.currency === 'USD' ? p.amount_currency : p.amount_iqd)), p.currency)})؟`, { danger: true, okLabel: 'حذف' }))) return;
      try {
        await api.del(`/api/pos/payments/${p.id}`);
        toast('تم حذف الدفعة', 'ok');
        m.close();
        await accountStage(S.cid);
        paymentsModal();
      } catch (_) { /* ظهر الخطأ */ }
      return;
    }
    if (e.target.closest('[data-edit]')) {
      const cell = tr.querySelector('[data-amt]');
      const usd = p.currency === 'USD';
      cell.innerHTML = `<div class="flex items-center gap-1"><input type="number" class="w-24 px-2 py-1 border-2 border-blue-400 rounded text-center font-bold" value="${Math.abs(usd ? p.amount_currency : p.amount_iqd)}"><span class="text-xs">${usd ? '$' : curOf(p) === 'USD' ? 'د.ع' : ''}</span>
        <button type="button" data-sv class="bg-emerald-500 hover:bg-emerald-600 text-white rounded p-1" title="حفظ">✓</button><button type="button" data-cx class="bg-gray-300 hover:bg-gray-400 text-gray-700 rounded p-1" title="إلغاء">✕</button></div>`;
      const inp = cell.querySelector('input');
      inp.focus();
      inp.select();
      const save = async () => {
        const val = Number(inp.value);
        if (!val || val <= 0) { toast('أدخل مبلغ صحيح', 'err'); return; }
        try {
          await api.put(`/api/pos/payments/${p.id}`, { amount: val });
          toast('تم تعديل الدفعة', 'ok');
          m.close();
          await accountStage(S.cid);
          paymentsModal();
        } catch (_) { /* ظهر الخطأ */ }
      };
      cell.querySelector('[data-sv]').addEventListener('mousedown', (ev) => { ev.preventDefault(); save(); });
      cell.querySelector('[data-cx]').addEventListener('mousedown', (ev) => { ev.preventDefault(); m.close(); paymentsModal(); });
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') save();
        if (ev.key === 'Escape') { ev.stopPropagation(); m.close(); paymentsModal(); }
      });
    }
  });
}

// ═════════════ المرحلة 3: الفاتورة (إنشاء / تعديل) ═════════════
const COLS_BASE = '6rem minmax(0,1fr) 5rem 5rem 8rem 6rem 4rem 6rem 10.5rem';
const COLS_COST = '6rem minmax(0,1fr) 5rem 5rem 5rem 5rem 8rem 6rem 4rem 6rem 10.5rem';
const ROW_H = 53;
const CART_H = 70;
const PIECE_H = 84;

// بحث المواد: كل كلمة بأي ترتيب + تطبيع عربي + الكود البديل (مثل البرنامج الحالي)
function normS(s) {
  return enDigits(s).toLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه')
    .replace(/[ىئی]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ک/g, 'ك')
    .replace(/\s+/g, ' ')
    .trim();
}
const IDX = new WeakMap();
function idxOf(p) {
  let x = IDX.get(p);
  if (!x) {
    const name = normS(p.name);
    const codes = [p.sku, p.alt_code].map(normS).filter(Boolean);
    x = { name, codes, all: [name, ...codes].join(' ') };
    IDX.set(p, x);
  }
  return x;
}
function searchProducts(list, query) {
  const q = normS(query);
  if (!q) return list;
  const toks = q.split(' ');
  const ranked = [];
  list.forEach((p, i) => {
    const x = idxOf(p);
    if (!toks.every((t) => x.all.includes(t))) return;
    const rank = x.codes.includes(q) ? 0 : (x.name.includes(q) || x.codes.some((cd) => cd.startsWith(q))) ? 1 : 2;
    ranked.push({ p, rank, i });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.i - b.i);
  return ranked.map((r) => r.p);
}

// أسعار المادة بعملة الفاتورة. سعر الدولار: المكتوب على المادة، وإن لم يُكتب فسعر الدينار ÷ سعر صرف الفاتورة.
// وسعر القطعة: المسجّل على المادة، وإن لم يُسجَّل فسعر الكارتون ÷ التعبئة
const isUsd = () => INV.cur === 'USD';
const packOf = (p) => Number(p.pack_size) || 1;
const cartonPriceIn = (p, cur, rate) => {
  const iqd = Number(p.sell_price_iqd) || 0;
  return cur === 'USD' ? Number(p.sell_price_usd) || unitUsd(iqd / rate) : iqd;
};
const piecePriceIn = (p, cur, rate) => {
  const iqd = Number(p.unit_price_iqd) || Math.round((Number(p.sell_price_iqd) || 0) / packOf(p));
  if (cur !== 'USD') return iqd;
  return Number(p.unit_price_usd) || unitUsd(Number(p.sell_price_usd) ? p.sell_price_usd / packOf(p) : iqd / rate);
};
const priceIn = (p, piece, cur, rate) => (piece ? piecePriceIn : cartonPriceIn)(p, cur, rate);
const posPrice = (p) => cartonPriceIn(p, INV.cur, INV.rate);
const piecePrice = (p) => piecePriceIn(p, INV.cur, INV.rate);
const priceFor = (p, piece) => (piece ? piecePrice(p) : posPrice(p));
const lastFor = (pid, piece) => INV.last[INV.cur][piece ? 'piece' : 'carton'][pid];
const lineTot = (it) => (isUsd() ? r2(it.unit_price * it.qty) : it.unit_price * it.qty);
const shown = (n) => `${fmtA(n)}${isUsd() ? '$' : ''}`;
const lastPrices = (acc) => ({ IQD: acc.last_prices || { carton: {}, piece: {} }, USD: acc.last_prices_usd || { carton: {}, piece: {} } });
const balances = (c) => ({ IQD: Number(c.balance_iqd) || 0, USD: Number(c.balance_usd) || 0 });
const findItem = (k) => INV.cart.find((x) => x.key === k);

async function openInvoice(group) {
  const c = S.acc.customer;
  let P;
  try { P = await api.get('/api/pos/products'); } catch (_) { return; }
  INV = {
    customer: c,
    bal: balances(c),
    cur: (group ? group.currency : c.sale_currency) === 'USD' ? 'USD' : 'IQD', // الفاتورة كلها بعملة واحدة، والجديدة بآخر عملة للزبون
    rate: (group && Number(group.rate)) || Number(P.usd_rate) || 1500,
    products: P.rows,
    byId: new Map(P.rows.map((p) => [p.id, p])),
    meta: P,
    cart: [],
    keys: new Set(),
    pt: S.acc.walkin ? 'CASH' : 'CREDIT', // الزبون باسمه يبدأ آجل: لا تسديد إلا باختيار «نقدي»
    showCost: false,
    hideZero: localStorage.getItem('pos_hide_zero') === '1',
    search: '',
    cartSearch: '',
    disc: 0,
    note: '',
    editing: null,
    last: lastPrices(S.acc),
    walkin: !!S.acc.walkin,
    saving: false,
  };
  if (group) {
    const live = group.lines.filter((l) => l.status !== 'CANCELLED').sort((a, b) => a.order_code - b.order_code);
    for (const l of live) {
      const p = INV.byId.get(l.product_id) || {
        id: l.product_id, sku: l.sku, name: l.product_name, pack_size: l.pack_size, sell_price_iqd: l.unit_price_iqd, unit_price_iqd: 0, cost_iqd: null, synthetic: true,
      };
      const isPiece = !!l.is_piece_sale;
      const pack = isPiece ? 1 : (Number(p.pack_size) || Number(l.pack_size) || 1);
      let key = `${p.id}_${pack}`;
      for (let n = 2; INV.cart.some((x) => x.key === key); n += 1) key = `${p.id}_${pack}_d${n}`;
      INV.cart.push({
        key,
        mode: isPiece ? 'piece' : 'carton',
        product: p,
        qty: isPiece ? l.total_pieces : l.qty,
        pack_size: pack,
        unit_price: !isPiece ? l.money.unit : (isUsd() ? r3 : Math.round)(l.money.unit / (Number(l.pack_size) || 1)),
        discount: Number(l.money.discount) || 0,
        warehouse_id: l.warehouse_id,
        order_id: l.id,
      });
    }
    INV.editing = { cart_id: group.cart_id, order_code: group.order_code };
    INV.note = group.note || '';
    INV.pt = group.payment_type === 'CREDIT' ? 'CREDIT' : 'CASH';
  }
  INV.base = JSON.stringify(invState());
  renderInvoice();
}

// ───── عمل غير محفوظ (للتبويبات) ─────
const invState = () => ({
  cart: INV.cart.map((it) => ({
    key: it.key, mode: it.mode, pid: it.product.id, qty: it.qty, pack_size: it.pack_size, unit_price: it.unit_price, discount: it.discount || 0, warehouse_id: it.warehouse_id || null, order_id: it.order_id || null,
  })),
  disc: INV.disc || 0,
  note: INV.note,
  pt: INV.pt,
  ...(isUsd() ? { cur: INV.cur, rate: INV.rate } : {}),
});
function isDirty() {
  if (!INV) return false;
  if (INV.editing) return JSON.stringify(invState()) !== INV.base;
  return INV.cart.length > 0 || !!INV.note.trim() || !!INV.disc;
}
// مسودة القائمة المفتوحة، أو null إن لم يكن فيها شيء غير محفوظ. مع كل سطر نسخة من المادة (إن أُوقفت قبل الاسترجاع)
function snapshot() {
  if (!S || !isDirty()) return null;
  const d = invState();
  d.cart.forEach((x, i) => {
    const p = INV.cart[i].product;
    x.p = {
      id: p.id, sku: p.sku, name: p.name, pack_size: p.pack_size, sell_price_iqd: p.sell_price_iqd, unit_price_iqd: p.unit_price_iqd, sell_price_usd: p.sell_price_usd, unit_price_usd: p.unit_price_usd,
    };
  });
  d.quick = !!INV.quick;
  d.editing = INV.editing ? { cart_id: INV.editing.cart_id, base: INV.base } : null;
  return d;
}
async function restoreDraft(d) {
  let g = null;
  if (d.editing) {
    g = S.acc.invoices.find((x) => x.cart_id === d.editing.cart_id && !x.cancelled);
    if (!g) { toast('الفاتورة التي كنت تعدّلها حُذفت، فلم تُسترجع تعديلاتك عليها', 'err'); return true; }
  }
  INV = null;
  await openInvoice(g);
  if (!INV) return false;
  if (g && INV.base !== d.editing.base) toast('تغيّرت هذه الفاتورة بعد تعديلك غير المحفوظ — راجعها قبل الحفظ', 'err');
  const ids = new Set(INV.cart.map((x) => x.order_id).filter(Boolean));
  INV.cart = d.cart.map(({ p, pid, ...x }) => ({
    ...x, order_id: ids.has(x.order_id) ? x.order_id : undefined, product: INV.byId.get(pid) || { ...p, cost_iqd: null, synthetic: true },
  }));
  INV.disc = d.disc;
  INV.note = d.note;
  INV.pt = d.pt;
  INV.cur = d.cur === 'USD' ? 'USD' : 'IQD';
  if (d.rate) INV.rate = d.rate;
  INV.quick = d.quick;
  renderInvoice();
  if (d.quick) lastSaleBox();
  return true;
}
async function leaveOk(okLabel) {
  if (!S.ctx.tab || !isDirty()) return true;
  return confirmBox('القائمة المفتوحة فيها عمل غير محفوظ، وإذا تركتها يضيع.', { title: 'قائمة غير محفوظة', okLabel, danger: true });
}
// الرجوع لتبويب مفتوح: القائمة كما هي، والأرصدة والحساب بآخر حالتهما
async function show() {
  if (!S || !S.cid || !S.acc) return;
  if (INV) {
    vRender(false);
    if (!document.getElementById('modals').childElementCount) V.search.focus();
  }
  const inv = INV;
  const url = `/api/pos/customers/${S.cid}/account${inv && inv.quick ? '?brief=1' : ''}`;
  let acc;
  let P;
  try {
    [acc, P] = await Promise.all([api.get(url, { quiet: true }), inv ? api.get('/api/pos/products', { quiet: true }) : null]);
  } catch (_) { return; }
  if (INV !== inv || (inv && inv.saving)) return;
  if (!inv) {
    if (JSON.stringify(acc) === JSON.stringify(S.acc)) return;
    S.acc = acc;
    const y = S.el.querySelector('[data-ascroll]')?.scrollTop || 0;
    renderAccount();
    S.el.querySelector('[data-ascroll]').scrollTop = y;
    return;
  }
  S.acc = acc;
  inv.bal = balances(acc.customer);
  inv.last = lastPrices(acc);
  const bal = S.el.querySelector('[data-cbal]');
  if (bal) bal.textContent = both(inv.bal.IQD, inv.bal.USD);
  inv.meta = P;
  inv.products = P.rows.map((p) => {
    const old = inv.byId.get(p.id);
    if (!old || old.synthetic) { inv.byId.set(p.id, p); return p; }
    IDX.delete(old);
    return Object.assign(old, p);
  });
  if (!V.canvas.contains(document.activeElement)) rebuild(false);
}

// قائمة العرض: أسطر الفاتورة أولاً (إلا عند البحث) ثم باقي المواد
function displayRows() {
  const cq = INV.cartSearch.trim().toLowerCase();
  if (cq) {
    return INV.cart.filter((it) => [it.product.name, it.product.sku, it.product.alt_code].some((v) => String(v || '').toLowerCase().includes(cq)))
      .map((it) => ({ product: it.product, item: it }));
  }
  const keys = new Set(INV.cart.map((x) => x.key));
  const full = new Set();
  const partial = new Set();
  for (const p of INV.products) {
    const op = Number(p.pack_size) || 1;
    const hc = keys.has(`${p.id}_${op}`);
    const hp = keys.has(`${p.id}_1`);
    if (op <= 1) { if (hc) full.add(p.id); } else if (hc && hp) full.add(p.id); else if (hc || hp) partial.add(p.id);
  }
  const inStock = (p) => p.synthetic || (Number(p.stock_cartons) || 0) * (Number(p.pack_size) || 1) + (Number(p.stock_loose) || 0) > 0;
  let other = INV.products.filter((p) => !full.has(p.id) && !partial.has(p.id) && (!INV.hideZero || inStock(p)));
  let part = INV.products.filter((p) => partial.has(p.id));
  if (INV.search) { other = searchProducts(other, INV.search); part = searchProducts(part, INV.search); }
  const cartRows = INV.cart.map((it) => ({ product: it.product, item: it }));
  const partRows = part.map((p) => ({ product: p, item: null }));
  const otherRows = other.map((p) => ({ product: p, item: null }));
  return INV.search ? [...partRows, ...otherRows, ...cartRows] : [...cartRows, ...partRows, ...otherRows];
}

const V = {
  rows: [], off: [0], nodes: new Map(), raf: 0,
};
const rowHeight = (r) => (!r.item ? ROW_H : (r.item.mode === 'piece' && (Number(r.product.pack_size) || 1) > 1 ? PIECE_H : CART_H));

function renderInvoice() {
  const c = INV.customer;
  const canCost = !!INV.meta.show_cost;
  S.el.innerHTML = `<div class="pos-root"><div class="pos-full flex flex-col bg-white overflow-hidden" dir="rtl">
    <div class="p-3 border-b flex items-center gap-2">
      <input type="text" data-psearch autocomplete="off" placeholder="ابحث بالاسم أو الكود..." class="flex-1 min-w-0 px-4 py-3 text-lg border rounded-lg focus:outline-none border-gray-300 focus:border-blue-500">
      <button type="button" data-psclear class="hidden px-3 py-3 rounded-lg bg-gray-200 hover:bg-gray-300 text-gray-700" title="مسح البحث">${icon('x', 'w-5 h-5')}</button>
    </div>
    <div class="px-4 py-2 bg-gray-50 border-b flex flex-wrap items-center justify-between text-sm gap-2">
      <div class="flex flex-wrap items-center gap-4">
        <button type="button" data-back class="text-blue-600 hover:text-blue-800">→ رجوع</button>
        <span class="font-bold">${esc(c.name || '')}</span>
        ${INV.walkin ? '' : `<span class="text-gray-500">الرصيد: <span data-cbal>${both(INV.bal.IQD, INV.bal.USD)}</span></span>`}
        ${INV.editing ? '<span class="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded text-xs font-bold">✏️ وضع التعديل</span>' : ''}
        <span class="flex items-center gap-2" data-lastsale></span>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex items-center gap-1" data-cswrap>
          <div class="relative">
            ${icon('search', 'w-3.5 h-3.5 absolute right-2 top-1/2 -translate-y-1/2 text-amber-500 pointer-events-none')}
            <input type="text" data-cartsearch placeholder="بحث داخل القائمة..." class="w-40 md:w-56 pr-7 pl-6 py-1.5 text-sm border-2 border-amber-300 bg-amber-50 rounded-lg focus:border-amber-500 focus:outline-none">
            <button type="button" data-csclear class="absolute left-1 top-1/2 -translate-y-1/2 text-gray-500 hover:text-red-600 p-0.5" title="مسح البحث">${icon('x', 'w-3.5 h-3.5')}</button>
          </div>
          <span data-cscount class="text-xs font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded whitespace-nowrap"></span>
        </div>
        <button type="button" data-hidez class="px-3 py-1 rounded text-xs" title="المواد التي رصيدها صفر أو أقل"></button>
        ${canCost ? '<button type="button" data-cost class="px-3 py-1 rounded text-xs"></button>' : ''}
        <div class="flex items-center gap-1 pos-cur" title="عملة الفاتورة">
          <button type="button" data-ic="IQD">دينار</button><button type="button" data-ic="USD">دولار</button>
          <label data-ratebx class="flex items-center gap-1 text-xs text-gray-600">سعر الصرف <input type="number" data-irate value="${INV.rate}" class="w-20 px-2 py-1 border rounded text-center font-bold"></label>
        </div>
        <button type="button" data-pt="CASH" class="px-3 py-1 rounded">نقدي</button>
        ${INV.walkin ? '' : '<button type="button" data-pt="CREDIT" class="px-3 py-1 rounded">آجل</button>'}
      </div>
    </div>
    <div class="flex-1 min-h-0 flex flex-col">
      <div data-scroll class="flex-1 min-h-0 overflow-auto">
        <div data-head class="grid bg-gray-100 sticky top-0 z-10 border-b font-medium text-gray-600 pos-grid-min"></div>
        <div data-canvas class="pos-grid-min" style="position:relative;width:100%"></div>
        <div data-empty></div>
      </div>
    </div>
    <div data-foot class="shrink-0 border-t-2 border-gray-300 bg-gray-50 px-4 md:px-6 py-4 flex flex-col xl:flex-row items-center justify-between gap-4 shadow-[0_-4px_12px_rgba(0,0,0,0.1)]">
      <div class="flex flex-wrap items-center gap-4 md:gap-8 text-base">
        <span>الأصناف: <b class="text-lg" data-titems>0</b></span>
        <span>الوحدات: <b class="text-lg" data-tunits>0</b></span>
        <div class="flex items-center gap-2"><span data-discl>خصم:</span><input type="number" data-disc value="${INV.disc || ''}" class="w-28 px-3 py-2 border-2 rounded-lg text-center text-base font-bold" placeholder="0"></div>
        <div class="flex items-center gap-2"><span>📝</span><input type="text" data-note value="${esc(INV.note)}" class="w-52 px-3 py-2 border-2 rounded-lg text-right text-sm" placeholder="ملاحظة الفاتورة..."></div>
      </div>
      <div class="flex flex-wrap items-center gap-2 md:gap-5 w-full xl:w-auto justify-center">
        <div class="text-left"><div class="text-sm text-gray-500">الإجمالي</div><div class="text-2xl md:text-3xl font-black" data-ttotal>0</div><div class="text-xs text-gray-500" data-teq></div></div>
        <button type="button" data-lastall class="px-4 py-3 border border-purple-300 text-purple-600 rounded-lg hover:bg-purple-50 font-medium" title="تطبيق آخر سعر على كل المنتجات">تعميم آخر سعر</button>
        <button type="button" data-print class="px-4 py-3 border rounded-lg hover:bg-gray-100" title="طباعة">${icon('printer', 'w-5 h-5')}</button>
        <button type="button" data-save class="px-8 py-3 ${INV.editing ? 'bg-green-600 hover:bg-green-700' : 'bg-blue-600 hover:bg-blue-700'} text-white rounded-lg font-bold">${INV.editing ? '✓ حفظ التعديلات' : 'حفظ الفاتورة'}</button>
      </div>
    </div>
  </div></div>`;
  const $ = (s) => S.el.querySelector(s);
  V.scroll = $('[data-scroll]');
  V.canvas = $('[data-canvas]');
  V.head = $('[data-head]');
  V.nodes = new Map();
  const search = $('[data-psearch]');
  V.search = search;
  search.addEventListener('input', () => {
    INV.search = search.value;
    if (INV.cartSearch) { INV.cartSearch = ''; $('[data-cartsearch]').value = ''; }
    rebuild(true);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { search.value = ''; INV.search = ''; rebuild(true); return; }
    if (e.key !== 'Enter' || !INV.search.trim()) return;
    // باركود/كود كامل: يضاف مباشرة إن طابق كوداً أو كانت النتيجة واحدة
    const q = normS(INV.search);
    const hits = searchProducts(INV.products, INV.search);
    const exact = hits.find((p) => idxOf(p).codes.includes(q));
    const pick = exact || (hits.length === 1 ? hits[0] : null);
    if (pick) addToCart(pick, (Number(pick.pack_size) || 1) > 1); // الأولوية للقطعة
  });
  const cs = $('[data-cartsearch]');
  cs.addEventListener('input', () => {
    INV.cartSearch = cs.value;
    if (INV.search) { INV.search = ''; search.value = ''; }
    rebuild(true);
  });
  $('[data-csclear]').addEventListener('click', () => { cs.value = ''; INV.cartSearch = ''; rebuild(true); cs.focus(); });
  $('[data-psclear]').addEventListener('click', () => { search.value = ''; INV.search = ''; rebuild(true); search.focus(); });
  $('[data-hidez]').addEventListener('click', () => { INV.hideZero = !INV.hideZero; localStorage.setItem('pos_hide_zero', INV.hideZero ? '1' : ''); rebuild(true); });
  const costB = $('[data-cost]');
  if (costB) costB.addEventListener('click', () => { INV.showCost = !INV.showCost; renderHead(); rebuild(false); });
  S.el.querySelectorAll('[data-ic]').forEach((b) => b.addEventListener('click', () => setCurrency(b.dataset.ic)));
  $('[data-irate]').addEventListener('change', (e) => setRate(e.target));
  S.el.querySelectorAll('[data-pt]').forEach((b) => b.addEventListener('click', () => { INV.pt = b.dataset.pt; updateBars(); }));
  $('[data-back]').addEventListener('click', async () => {
    const q = INV.quick;
    if (q && S.ctx.tab && !INV.editing) { S.ctx.navigate('pos'); return; } // البيع النقدي يبقى مفتوحاً بتبويبه
    if (!(await leaveOk('رجوع دون حفظ'))) return;
    INV = null;
    if (!q) renderAccount(); else if (S.ctx.tab) quickSale(); else S.ctx.navigate('pos');
  });
  $('[data-disc]').addEventListener('input', (e) => { INV.disc = Number(e.target.value) || 0; updateTotals(); });
  $('[data-note]').addEventListener('input', (e) => { INV.note = e.target.value; });
  $('[data-lastall]').addEventListener('click', applyLastAll);
  $('[data-print]').addEventListener('click', printCart);
  $('[data-save]').addEventListener('click', checkout);
  V.scroll.addEventListener('scroll', () => {
    if (V.raf) return;
    V.raf = requestAnimationFrame(() => { V.raf = 0; if (INV && V.canvas.isConnected) vRender(false); });
  });
  V.canvas.addEventListener('click', onCanvasClick);
  V.canvas.addEventListener('input', onCanvasInput);
  V.canvas.addEventListener('change', onCanvasChange);
  renderHead();
  rebuild(true);
  search.focus();
}

function gridTpl() { return INV.showCost ? COLS_COST : COLS_BASE; }

function renderHead() {
  const multi = INV.meta.warehouses.length > 1;
  V.head.style.gridTemplateColumns = gridTpl();
  V.head.innerHTML = `<div class="text-right px-3 py-3">الكود</div><div class="text-right px-3 py-3">المنتج</div><div class="text-center px-3 py-3">المتوفر</div>
    ${INV.showCost ? '<div class="text-center px-3 py-3 text-yellow-700 bg-yellow-50">الكلفة</div><div class="text-center px-3 py-3 text-green-700 bg-green-50">الهامش</div>' : ''}
    <div class="text-center px-3 py-3">آخر سعر</div><div class="text-center px-3 py-3">الكمية</div><div class="text-center px-3 py-3">السعر</div>
    <div class="text-center px-3 py-3">تعبئة</div><div class="text-center px-3 py-3">الإجمالي</div><div class="text-center px-3 py-3">${multi ? 'المخزن' : ''}</div>`;
}

function rebuild(resetScroll) {
  if (!INV || !V.canvas || !V.canvas.isConnected) return;
  INV.keys = new Set(INV.cart.map((x) => x.key));
  V.rows = displayRows();
  V.off = new Array(V.rows.length + 1);
  V.off[0] = 0;
  for (let i = 0; i < V.rows.length; i += 1) V.off[i + 1] = V.off[i] + rowHeight(V.rows[i]);
  V.canvas.style.height = `${V.off[V.rows.length]}px`;
  S.el.querySelector('[data-empty]').innerHTML = V.rows.length ? '' : '<div class="text-center py-12 text-gray-400">لا توجد نتائج</div>';
  if (resetScroll) V.scroll.scrollTop = 0;
  vRender(true);
  updateBars();
  updateTotals();
}

function visibleRange() {
  const n = V.rows.length;
  if (!n) return [0, -1];
  const hh = V.head.offsetHeight || 48;
  const top = V.scroll.scrollTop - hh - 500;
  const bottom = V.scroll.scrollTop - hh + V.scroll.clientHeight + 500;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (V.off[mid + 1] > top) hi = mid; else lo = mid + 1; }
  let end = lo;
  while (end < n - 1 && V.off[end + 1] < bottom) end += 1;
  return [lo, end];
}

function vRender(force) {
  if (force) { V.canvas.innerHTML = ''; V.nodes = new Map(); }
  const [s, e] = visibleRange();
  for (const [i, node] of V.nodes) if (i < s || i > e) { node.remove(); V.nodes.delete(i); }
  const add = [];
  for (let i = s; i <= e; i += 1) if (!V.nodes.has(i)) add.push(i);
  if (!add.length) return;
  const t = document.createElement('template');
  t.innerHTML = add.map(rowHtml).join('');
  [...t.content.children].forEach((node, k) => { V.nodes.set(add[k], node); V.canvas.appendChild(node); });
}

function refreshRow(key) {
  const i = V.rows.findIndex((r) => r.item && r.item.key === key);
  if (i < 0 || !V.nodes.has(i)) return;
  const t = document.createElement('template');
  t.innerHTML = rowHtml(i);
  const node = t.content.firstElementChild;
  V.nodes.get(i).replaceWith(node);
  V.nodes.set(i, node);
}

function costOf(p, item) {
  const full = Number(p.cost_iqd) || 0;
  const c = item && item.mode === 'piece' && packOf(p) > 1 ? full / packOf(p) : full;
  return isUsd() ? unitUsd(c / INV.rate) : c === full ? full : Math.round(c);
}

// تبديل عملة الفاتورة: السعر الافتراضي يصير افتراضي العملة الجديدة، والسعر المكتوب باليد يتحول بسعر الصرف
// (والرجوع للعملة الأولى يعيد السعر كما كان ما دام لم يُغيَّر)
function setCurrency(cur) {
  if (!INV || cur === INV.cur) return;
  const old = INV.cur;
  const conv = (v) => (cur === 'USD' ? unitUsd(v / INV.rate) : Math.round(v * INV.rate));
  const move = (o, key, dflt) => {
    const back = o.alt && o.alt[key];
    const was = o[key];
    if (back && back.cur === cur && back.at === was) o[key] = back.val;
    else o[key] = dflt !== undefined && was === dflt[0] ? dflt[1] : conv(was || 0);
    o.alt = { ...o.alt, [key]: { cur: old, val: was, at: o[key] } };
  };
  INV.cart.forEach((it) => {
    const piece = it.mode === 'piece' && packOf(it.product) > 1;
    move(it, 'unit_price', [priceIn(it.product, piece, old, INV.rate), priceIn(it.product, piece, cur, INV.rate)]);
    if (it.discount) move(it, 'discount');
  });
  if (INV.disc) { move(INV, 'disc'); S.el.querySelector('[data-disc]').value = INV.disc; }
  INV.cur = cur;
  rebuild(false);
  if (INV.walkin || INV.editing) return; // الفاتورة المحفوظة تُثبّت عملتها عند حفظ التعديل
  S.acc.customer.sale_currency = cur;
  api.put(`/api/pos/customers/${INV.customer.id}/currency`, { currency: cur }, { quiet: true }).catch(() => {});
}
// سعر صرف الفاتورة: الأسطر الجديدة ذات السعر المحسوب تتبعه، وما كُتب باليد أو كان محفوظاً يبقى
function setRate(input) {
  const v = Number(input.value);
  if (!(v > 0)) { input.value = INV.rate; toast('أدخل سعر صرف صحيحاً', 'err'); return; }
  const old = INV.rate;
  INV.cart.forEach((it) => {
    if (it.order_id) return;
    const piece = it.mode === 'piece' && packOf(it.product) > 1;
    if (it.unit_price === priceIn(it.product, piece, 'USD', old)) it.unit_price = priceIn(it.product, piece, 'USD', v);
  });
  INV.rate = v;
  rebuild(false);
}

function rowHtml(i) {
  const { product: p, item } = V.rows[i];
  const origPack = Number(p.pack_size) || 1;
  const displayPrice = posPrice(p);
  const actualCost = costOf(p, item);
  const margin = r3((item ? item.unit_price : displayPrice) - actualCost);
  const lastPrice = lastFor(p.id, !!item && item.mode === 'piece');
  const multi = INV.meta.warehouses.length > 1;
  const defWh = INV.meta.default_warehouse_id;
  const lineWh = item ? (Number(item.warehouse_id) || defWh) : 0;
  const whChanged = !!item && lineWh !== defWh;
  let stock = p.synthetic ? '—' : Number(p.stock_cartons) || 0;
  let loose = p.synthetic ? 0 : Number(p.stock_loose) || 0;
  let whName = '';
  if (item && multi && !p.synthetic) {
    const ws = (p.stock_wh || {})[lineWh] || [0, 0];
    [stock, loose] = ws;
    whName = (INV.meta.warehouses.find((w) => w.id === lineWh) || {}).name || '';
  }
  const stockClass = stock === '—' ? 'text-gray-400' : Number(stock) * origPack + loose <= 0 ? 'text-red-500' : Number(stock) < 10 ? 'text-orange-500' : 'text-green-600';
  const rowBg = item ? (item.unit_price < actualCost && actualCost > 0 ? 'bg-red-50' : 'bg-green-50') : '';
  const isPieceRow = !!item && item.mode === 'piece';
  const k = item ? esc(item.key) : '';
  const qtyCtl = item ? `<div class="flex items-center justify-center gap-1 sm:gap-2">
      <button type="button" data-act="minus" data-k="${k}" class="w-8 sm:w-10 h-9 sm:h-10 bg-gray-200 hover:bg-gray-300 rounded font-bold text-xl sm:text-2xl leading-none">−</button>
      <input type="number" min="0" data-f="qty" data-k="${k}" value="${item.qty}" class="w-12 sm:w-16 px-1 sm:px-2 py-2 border rounded text-center font-bold text-base sm:text-lg">
      <button type="button" data-act="plus" data-k="${k}" class="w-8 sm:w-10 h-9 sm:h-10 bg-gray-200 hover:bg-gray-300 rounded font-bold text-xl sm:text-2xl leading-none">+</button>
    </div>` : '<span class="text-gray-300">—</span>';
  const priceCtl = item ? `<input type="number" data-f="price" data-k="${k}" value="${item.unit_price}" class="w-14 sm:w-20 px-1 py-1 border rounded text-center">`
    : `<span class="font-medium">${shown(displayPrice)}</span>${origPack > 1 ? `<div class="text-[10px] text-orange-600 font-bold leading-tight" title="سعر القطعة">${shown(piecePrice(p))} ق</div>` : ''}`;
  const packCtl = item ? `<div class="flex flex-col items-center gap-0.5">
      <input type="number" value="${item.pack_size}" ${isPieceRow ? 'disabled' : 'readonly'} class="w-11 sm:w-14 px-1 py-1 border rounded text-center text-sm">
      ${isPieceRow ? '<span class="text-[10px] text-orange-600 font-bold">قطعة</span>' : ''}
      ${origPack > 1 ? `<button type="button" data-act="mode" data-k="${k}" class="text-xs px-1.5 py-0.5 rounded whitespace-nowrap ${isPieceRow ? 'bg-orange-100 text-orange-700 font-bold' : 'bg-blue-100 text-blue-700'}" title="${isPieceRow ? 'تحويل لكارتون' : 'تحويل لقطعة'}">${isPieceRow ? '⬅ كرتون' : '⬅ قطعة'}</button>` : ''}
    </div>` : `<span class="text-gray-600">${origPack}</span>`;
  const whSel = item && multi ? `<select data-f="wh" data-k="${k}" title="المخزن الذي تُسحب منه هذه المادة" class="text-xs px-1 py-1 border rounded max-w-[6.5rem] ${whChanged ? 'border-amber-400 bg-amber-50 text-amber-800 font-bold' : 'border-gray-300 bg-white text-gray-600'}">
      ${INV.meta.warehouses.map((w) => `<option value="${w.id}" ${w.id === lineWh ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>` : '';
  // الوحدة الثانية لنفس المادة: سطر مستقل تحت هذا السطر
  const otherPiece = !isPieceRow;
  const both2 = item && origPack > 1 && !p.synthetic && !INV.keys.has(`${p.id}_${otherPiece ? 1 : origPack}`)
    ? `<button type="button" data-act="${otherPiece ? 'addp' : 'add'}" data-pid="${p.id}" class="h-9 px-2 text-white rounded-lg font-bold text-xs whitespace-nowrap leading-none ${otherPiece ? 'bg-orange-500 hover:bg-orange-600' : 'bg-blue-600 hover:bg-blue-700'}" title="${otherPiece ? 'بيع قطع من نفس المادة بسطر ثانٍ' : 'بيع كارتون من نفس المادة بسطر ثانٍ'}">+ ${otherPiece ? 'قطعة' : 'كارتون'}</button>` : '';
  const actCtl = item ? `<div class="flex items-center justify-center gap-1">${both2}${whSel}<button type="button" data-act="del" data-k="${k}" class="text-red-500 hover:text-red-700 p-1" title="حذف">${icon('trash-2', 'w-5 h-5 inline')}</button></div>`
    : `<div class="flex gap-1 sm:gap-2 justify-center">
      ${origPack > 1 && !INV.keys.has(`${p.id}_1`) ? `<button type="button" data-act="addp" data-pid="${p.id}" class="h-9 px-2 text-white rounded-lg font-bold text-sm whitespace-nowrap leading-none bg-orange-500 hover:bg-orange-600" title="إضافة قطعة">قطعة</button>` : ''}
      ${!INV.keys.has(`${p.id}_${origPack}`) ? `<button type="button" data-act="add" data-pid="${p.id}" class="h-9 px-2 text-white rounded-lg font-bold text-sm whitespace-nowrap leading-none bg-blue-600 hover:bg-blue-700" title="إضافة كارتون">كارتون</button>` : ''}
    </div>`;
  const lastCtl = lastPrice ? `<button type="button" data-act="last" data-pid="${p.id}" ${item ? `data-k="${k}"` : ''} class="text-purple-600 font-medium hover:bg-purple-50 px-2 py-1 rounded transition-colors" title="تطبيق آخر سعر">${shown(lastPrice)}</button>`
    : '<span class="text-gray-300">—</span>';
  return `<div data-i="${i}" ${item ? `data-row="${k}"` : ''} class="pos-row grid items-center border-b hover:bg-gray-50 ${rowBg}" style="height:${rowHeight(V.rows[i])}px;transform:translateY(${V.off[i]}px);grid-template-columns:${gridTpl()}">
    <div class="px-3 py-2 text-gray-500 font-mono text-sm truncate">${esc(p.sku || '')}</div>
    <div class="px-3 py-2 font-medium text-base min-w-0 flex items-center gap-2"><div class="truncate min-w-0" title="${esc(p.name)}">${esc(p.name)}</div></div>
    <div class="px-3 py-2 text-center"><span class="font-medium ${stockClass}" data-stk>${stock}${stock === '—' ? '' : ' ك'}</span>${loose ? `<div class="text-xs font-bold leading-tight ${loose < 0 ? 'text-red-500' : 'text-orange-600'}" title="قطع مفردة">${loose} ق</div>` : ''}${whName ? `<div class="text-[10px] leading-tight ${whChanged ? 'text-amber-700 font-bold' : 'text-gray-400'}">${esc(whName)}</div>` : ''}</div>
    ${INV.showCost ? `<div class="px-3 py-2 text-center bg-yellow-50 text-yellow-800 font-mono text-sm">${p.synthetic ? '—' : fmtA(actualCost)}</div>
      <div data-mg class="px-3 py-2 text-center bg-green-50 font-mono text-sm ${margin >= 0 ? 'text-green-700' : 'text-red-600'}">${p.synthetic ? '—' : fmtA(margin)}</div>` : ''}
    <div class="px-3 py-2 text-center">${lastCtl}</div>
    <div class="px-3 py-2 text-center">${qtyCtl}</div>
    <div class="px-3 py-2 text-center">${priceCtl}</div>
    <div class="px-3 py-2 text-center">${packCtl}</div>
    <div class="px-3 py-2 text-center">${item ? `<span class="font-bold text-blue-600" data-tot>${shown(lineTot(item))}</span>` : '<span class="text-gray-300">—</span>'}</div>
    <div class="px-3 py-2 text-center">${actCtl}</div>
  </div>`;
}

// تحديث خفيف لسطر أثناء الكتابة (بلا إعادة رسم كي لا يضيع المؤشر)
function lightRow(it) {
  const node = V.canvas.querySelector(`[data-row="${CSS.escape(it.key)}"]`);
  if (!node) return;
  const tot = node.querySelector('[data-tot]');
  if (tot) tot.textContent = shown(lineTot(it));
  const cost = costOf(it.product, it);
  node.classList.toggle('bg-red-50', it.unit_price < cost && cost > 0);
  node.classList.toggle('bg-green-50', !(it.unit_price < cost && cost > 0));
  const mg = node.querySelector('[data-mg]');
  if (mg && !it.product.synthetic) {
    const m = r3(it.unit_price - cost);
    mg.textContent = fmtA(m);
    mg.classList.toggle('text-green-700', m >= 0);
    mg.classList.toggle('text-red-600', m < 0);
  }
}

function onCanvasClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act } = b.dataset;
  const it = b.dataset.k ? findItem(b.dataset.k) : null;
  const p = b.dataset.pid ? INV.byId.get(Number(b.dataset.pid)) : null;
  if (act === 'add') addToCart(p, false);
  else if (act === 'addp') addToCart(p, true);
  else if (act === 'minus' && it) { it.qty = Math.max(0, it.qty - 1); syncQty(it); } else if (act === 'plus' && it) { it.qty += 1; syncQty(it); } else if (act === 'del' && it) { INV.cart = INV.cart.filter((x) => x !== it); rebuild(false); } else if (act === 'mode' && it) toggleMode(it);
  else if (act === 'last') applyLast(Number(b.dataset.pid), it);
}

function syncQty(it) {
  const node = V.canvas.querySelector(`[data-row="${CSS.escape(it.key)}"] [data-f="qty"]`);
  if (node) node.value = it.qty;
  lightRow(it);
  updateTotals();
}

function onCanvasInput(e) {
  const t = e.target;
  if (!t.dataset || !t.dataset.k || !['qty', 'price'].includes(t.dataset.f)) return;
  const it = findItem(t.dataset.k);
  if (!it) return;
  if (t.dataset.f === 'qty') { const v = Number(t.value); it.qty = v >= 0 ? v : 0; } else it.unit_price = Number(t.value) || 0;
  lightRow(it);
  updateTotals();
}

function onCanvasChange(e) {
  const t = e.target;
  if (t.dataset.f !== 'wh') return;
  const it = findItem(t.dataset.k);
  if (!it) return;
  it.warehouse_id = Number(t.value) || null;
  refreshRow(it.key);
}

function addToCart(p, asPiece) {
  if (!p) return;
  const origPack = Number(p.pack_size) || 1;
  const pack = asPiece ? 1 : origPack;
  const price = priceFor(p, asPiece && origPack > 1);
  const key = `${p.id}_${pack}`;
  const ex = findItem(key);
  if (ex) ex.qty += 1;
  else {
    const line = {
      key, mode: asPiece ? 'piece' : 'carton', product: p, qty: 1, pack_size: pack, unit_price: price, discount: 0, warehouse_id: null,
    };
    const near = INV.cart.findIndex((x) => x.product.id === p.id); // نفس المادة بالوحدة الأخرى ⇐ تحتها مباشرة
    if (near < 0) INV.cart.push(line); else INV.cart.splice(near + 1, 0, line);
  }
  const had = !!INV.search;
  INV.search = '';
  V.search.value = '';
  rebuild(had);
  toast(`✓ ${p.name}${asPiece ? ' (قطعة)' : ''}`, 'ok', 900);
  V.search.focus();
}

// تبديل كرتون ⇄ قطعة (يدمج مع سطر الوضع الآخر إن وُجد)
function toggleMode(it) {
  const p = it.product;
  const oPack = Number(p.pack_size) || 1;
  if (oPack <= 1) return;
  const toCarton = it.mode === 'piece';
  const target = toCarton ? `${p.id}_${oPack}` : `${p.id}_1`;
  const upd = toCarton
    ? { pack_size: oPack, unit_price: posPrice(p) || it.unit_price * oPack, mode: 'carton' }
    : { pack_size: 1, unit_price: piecePrice(p) || (isUsd() ? unitUsd : Math.round)(it.unit_price / oPack), mode: 'piece' };
  const ex = INV.cart.find((x) => x.key === target && x !== it);
  if (ex) {
    ex.qty += it.qty;
    INV.cart = INV.cart.filter((x) => x !== it);
    toast('دُمج مع سطر الصنف الموجود', 'ok', 900);
  } else Object.assign(it, upd, { key: target });
  rebuild(false);
}

function applyLast(pid, it) {
  const lp = lastFor(pid, !!it && it.mode === 'piece');
  if (!lp) return;
  if (it) {
    it.unit_price = lp;
    refreshRow(it.key);
    updateTotals();
    toast('تم تطبيق آخر سعر', 'ok', 900);
    return;
  }
  const p = INV.byId.get(pid);
  if (!p) return;
  const pk = Number(p.pack_size) || 1;
  const key = `${p.id}_${pk}`;
  const ex = findItem(key);
  if (ex) ex.unit_price = lp;
  else {
    INV.cart.push({
      key, mode: 'carton', product: p, qty: 1, pack_size: pk, unit_price: lp, discount: 0, warehouse_id: null,
    });
  }
  rebuild(false);
  toast(`✓ ${p.name}`, 'ok', 900);
}

function applyLastAll() {
  let n = 0;
  INV.cart.forEach((it) => {
    const lp = lastFor(it.product.id, it.mode === 'piece');
    if (lp && lp !== it.unit_price) { it.unit_price = lp; n += 1; }
  });
  if (n) { rebuild(false); toast(`✓ تم تطبيق آخر سعر على ${n} منتج`, 'ok'); } else toast('لا توجد أسعار سابقة للتطبيق');
}

function totals() {
  const sum = INV.cart.reduce((s, it) => s + lineTot(it) - (it.discount || 0), 0);
  const subtotal = isUsd() ? r2(sum) : sum;
  return {
    subtotal,
    total: isUsd() ? r2(subtotal - (INV.disc || 0)) : subtotal - (INV.disc || 0),
    units: INV.cart.reduce((s, it) => s + it.qty * it.pack_size, 0),
    items: INV.cart.length,
  };
}

function updateTotals() {
  if (!INV || !S.el.querySelector('[data-foot]')) return;
  const t = totals();
  const q = (s) => S.el.querySelector(s);
  q('[data-titems]').textContent = t.items;
  q('[data-tunits]').textContent = t.units;
  q('[data-ttotal]').textContent = shown(t.total);
  q('[data-teq]').textContent = isUsd() ? `يعادل ${money(Math.round(t.total * INV.rate), 'IQD')}` : '';
  q('[data-foot]').classList.toggle('hidden', !INV.cart.length);
}

function updateBars() {
  const q = (s) => S.el.querySelector(s);
  if (!INV || !q('[data-cswrap]')) return;
  S.el.querySelectorAll('[data-pt]').forEach((b) => { b.className = `px-3 py-1 rounded ${INV.pt === b.dataset.pt ? 'bg-gray-800 text-white' : 'bg-gray-200'}`; });
  S.el.querySelectorAll('[data-ic]').forEach((b) => {
    const on = INV.cur === b.dataset.ic;
    b.className = `px-3 py-1 rounded ${on ? (isUsd() ? 'bg-green-600 text-white' : 'bg-blue-600 text-white') : 'bg-gray-200'}`;
  });
  q('[data-ratebx]').classList.toggle('hidden', !isUsd());
  q('[data-irate]').value = INV.rate;
  q('[data-discl]').textContent = isUsd() ? 'خصم ($):' : 'خصم:';
  const cb = q('[data-cost]');
  if (cb) {
    cb.className = `px-3 py-1 rounded text-xs ${INV.showCost ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-200 text-gray-600'}`;
    cb.textContent = INV.showCost ? '👁️ إخفاء الكلفة' : '👁️ الكلفة';
  }
  const hz = q('[data-hidez]');
  hz.className = `px-3 py-1 rounded text-xs ${INV.hideZero ? 'bg-yellow-100 text-yellow-800 font-bold' : 'bg-gray-200 text-gray-600'}`;
  hz.textContent = INV.hideZero ? 'إظهار النافد' : 'إخفاء النافد';
  q('[data-psclear]').classList.toggle('hidden', !INV.search);
  q('[data-cswrap]').classList.toggle('hidden', !INV.cart.length);
  q('[data-csclear]').classList.toggle('hidden', !INV.cartSearch);
  const cnt = q('[data-cscount]');
  cnt.classList.toggle('hidden', !INV.cartSearch.trim());
  cnt.textContent = `${V.rows.length} من ${INV.cart.length}`;
}

async function checkout() {
  if (INV.saving) return;
  const valid = INV.cart.filter((it) => Number(it.qty) > 0);
  if (!valid.length) { toast('لا توجد منتجات بكمية أكبر من صفر', 'err'); return; }
  const c = INV.customer;
  const rows = valid.map((it) => ({
    order_id: it.order_id || undefined,
    product_id: it.product.id,
    unit: it.mode,
    qty: it.qty,
    price: it.unit_price,
    line_discount: it.discount || 0,
    warehouse_id: it.warehouse_id || INV.meta.default_warehouse_id,
  }));
  const b = S.el.querySelector('[data-save]');
  const head = {
    rows, currency: INV.cur, rate: isUsd() ? INV.rate : undefined, discount: INV.disc || 0, note: INV.note, payment_type: INV.pt,
  };
  INV.saving = true;
  setBusy(b, true);
  try {
    if (INV.editing) {
      const r = await api.put(`/api/pos/invoices/${INV.editing.cart_id}`, head);
      toast(`✓ تم تحديث الفاتورة${cashMsg(r)}`, 'ok', 4000);
    } else {
      await api.post('/api/pos/invoice', { customer: { id: c.id }, ...head });
      toast('✓ تم حفظ الفاتورة', 'ok');
    }
    const again = INV.quick;
    INV = null;
    if (S.ctx.tab) S.ctx.tab.saved();
    if (again) await quickSale(); else await accountStage(S.cid);
  } catch (_) {
    if (INV) { INV.saving = false; setBusy(b, false); }
  }
}

// ═════════════ كل القوائم ═════════════
function logHeader(title, iconBox, extra = '') {
  return `<div class="bg-white border-b shadow-sm sticky top-0 z-10 pos-sticky"><div class="flex items-center gap-3 p-3 max-w-7xl mx-auto">
    <button type="button" data-back class="w-10 h-10 bg-slate-100 rounded-lg flex items-center justify-center hover:bg-slate-200">${icon('chevron-right', 'w-5 h-5')}</button>
    ${iconBox}<h1 class="text-xl font-bold text-slate-800">${title}</h1><div class="flex-1"></div>${extra}</div></div>`;
}

async function allInvoicesStage() {
  S.el.innerHTML = `<div class="pos-root min-h-screen bg-slate-50">
    ${logHeader('كل القوائم', `<div class="w-10 h-10 bg-purple-600 rounded-lg flex items-center justify-center flex-shrink-0">${icon('file-text', 'w-5 h-5 text-white')}</div>`,
    '<button type="button" data-refresh class="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg">🔄 تحديث</button><div class="text-left flex-shrink-0"><div class="text-xs text-slate-400">القوائم</div><div class="font-bold text-purple-600" data-n>0</div></div>')}
    <div class="p-3 max-w-7xl mx-auto"><div class="bg-white rounded-xl border shadow-sm overflow-hidden" data-body><div class="p-8 text-center text-slate-400">جاري التحميل...</div></div></div></div>`;
  const $ = (s) => S.el.querySelector(s);
  $('[data-back]').addEventListener('click', () => S.ctx.navigate('pos'));
  const load = async () => {
    if (!$('[data-body]')) return;
    $('[data-body]').innerHTML = '<div class="p-8 text-center text-slate-400">جاري التحميل...</div>';
    let d;
    try { d = await api.get('/api/pos/invoices?limit=500'); } catch (_) { return; }
    if (!$('[data-body]')) return;
    $('[data-n]').textContent = d.rows.length;
    $('[data-body]').innerHTML = !d.rows.length ? '<div class="p-8 text-center text-slate-400">لا توجد قوائم</div>' : `<div class="overflow-x-auto"><table class="w-full text-sm">
      <thead class="bg-slate-50 border-b"><tr><th class="px-3 py-2 text-right text-slate-600">التاريخ</th><th class="px-3 py-2 text-right text-slate-600">الزبون</th>
        <th class="px-3 py-2 text-right text-slate-600">الأصناف</th><th class="px-3 py-2 text-center text-slate-600">الكمية</th><th class="px-3 py-2 text-center text-slate-600">المبلغ</th><th class="px-3 py-2 text-center text-slate-600">الحالة</th></tr></thead>
      <tbody>${d.rows.map((g) => {
    const cartons = g.lines.reduce((s, l) => s + (l.is_piece_sale ? 0 : Number(l.qty || 0)), 0);
    const pieces = g.lines.reduce((s, l) => s + (l.is_piece_sale ? Number(l.total_pieces || 0) : 0), 0);
    const paid = g.status === 'PAID';
    return `<tr data-cid="${g.customer_id}" class="border-b hover:bg-slate-50 cursor-pointer ${paid ? '' : 'bg-red-50/30'}">
        <td class="px-3 py-2 text-slate-500 text-sm">${fDate(g.created_at)}</td>
        <td class="px-3 py-2 font-medium text-slate-800">${esc(g.customer_name || 'زبون')}</td>
        <td class="px-3 py-2"><div class="text-slate-600 truncate max-w-xs">${esc(g.lines.map((l) => l.product_name).slice(0, 2).join('، '))}${g.lines.length > 2 ? ` +${g.lines.length - 2}` : ''}</div></td>
        <td class="px-3 py-2 text-center font-semibold">${cartons > 0 ? `<bdi>${cartons}</bdi>` : ''}${cartons > 0 && pieces > 0 ? '<span class="text-gray-400 mx-0.5">+</span>' : ''}${pieces > 0 ? `<bdi class="text-orange-600 text-xs">${pieces}ق</bdi>` : ''}${!cartons && !pieces ? '<span>0</span>' : ''}</td>
        <td class="px-3 py-2 text-center font-bold text-primary-600">${amt(g.total, g.currency)}</td>
        <td class="px-3 py-2 text-center whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-xs font-bold ${paid ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">${paid ? '✓ مدفوع' : '○ مستحق'}</span></td></tr>`;
  }).join('')}</tbody></table></div>`;
  };
  $('[data-refresh]').addEventListener('click', load);
  $('[data-body]').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-cid]'); if (tr) S.ctx.navigate(`pos/${tr.dataset.cid}`); });
  load();
}

// ═════════════ سجل السماحات ═════════════
async function waiversStage() {
  const isAdmin = S.ctx.can('admin');
  S.el.innerHTML = `<div class="pos-root min-h-screen bg-slate-50">
    ${logHeader('سجل السماحات', '<div class="w-10 h-10 bg-pink-600 rounded-lg flex items-center justify-center flex-shrink-0"><span class="text-white text-lg">🤝</span></div>',
    '<div class="bg-pink-100 text-pink-700 px-4 py-2 rounded-xl font-bold" data-total>الإجمالي: 0</div><button type="button" data-refresh class="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg">🔄 تحديث</button>')}
    <div class="p-3 max-w-7xl mx-auto" data-body><div class="text-center py-12">${spin('w-8 h-8 text-primary-500 inline')}</div></div></div>`;
  const $ = (s) => S.el.querySelector(s);
  $('[data-back]').addEventListener('click', () => S.ctx.navigate('pos'));
  let rows = [];
  const th = (t, c) => `<th class="px-4 py-3 ${c ? 'text-center' : 'text-right'} text-slate-600">${t}</th>`;
  const paint = () => {
    if (!$('[data-body]')) return;
    $('[data-total]').textContent = `الإجمالي: ${both(...['IQD', 'USD'].map((k) => r2(rows.filter((w) => curOf(w) === k).reduce((s, w) => s + paidAmt(w), 0))))}`;
    $('[data-body]').innerHTML = !rows.length ? '<div class="text-center py-16 text-slate-400"><span class="text-5xl mb-4 block">🤝</span><p class="text-lg">لا توجد سماحات مسجلة</p></div>'
      : `<div class="bg-white rounded-xl border overflow-hidden"><table class="w-full text-sm"><thead class="bg-slate-50 sticky top-0"><tr>
        ${th('معتمد', 1)}${th('التاريخ')}${th('الزبون')}${th('المبلغ')}${th('ملاحظة')}${th('أنشئ بواسطة')}${th('عُدّل بواسطة')}${th('إجراءات', 1)}</tr></thead>
      <tbody>${rows.map((w) => `<tr data-wid="${w.id}" class="border-b hover:bg-pink-50/30 ${!w.approved ? 'bg-yellow-50' : ''}">
        <td class="px-4 py-3 text-center"><button type="button" data-ap title="${w.approved ? 'معتمد - اضغط لإلغاء' : 'غير معتمد - اضغط للاعتماد'}" class="w-7 h-7 rounded-md border-2 flex items-center justify-center transition-all ${w.approved ? 'bg-green-500 border-green-500 text-white' : 'bg-white border-gray-300 text-transparent hover:border-green-400'}">✓</button></td>
        <td class="px-4 py-3 text-slate-500">${fDate(w.at)}</td>
        <td class="px-4 py-3 font-semibold text-slate-800">${esc(w.customer_name || 'بدون اسم')}</td>
        <td class="px-4 py-3 font-bold text-pink-600">${amt(paidAmt(w), curOf(w))}</td>
        <td class="px-4 py-3 text-slate-500 text-xs">${esc(w.notes || '-')}</td>
        <td class="px-4 py-3 text-slate-500">${esc(w.user_name || '-')}</td>
        <td class="px-4 py-3 text-orange-600 text-xs font-semibold">${w.updated_by_name ? `✏️ ${esc(w.updated_by_name)}` : '-'}</td>
        <td class="px-4 py-3 text-center"><div class="flex items-center justify-center gap-1">
          <button type="button" data-ed class="p-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-lg transition-colors" title="تعديل">${icon('edit-2', 'w-4 h-4')}</button>
          ${isAdmin ? `<button type="button" data-dl class="p-1.5 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg transition-colors" title="حذف">${icon('trash-2', 'w-4 h-4')}</button>` : ''}
        </div></td></tr>`).join('')}</tbody></table></div>`;
  };
  const load = async () => {
    try { rows = (await api.get('/api/pos/waivers')).rows; } catch (_) { return; }
    paint();
  };
  $('[data-refresh]').addEventListener('click', load);
  $('[data-body]').addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-wid]');
    if (!tr) return;
    const w = rows.find((x) => x.id === Number(tr.dataset.wid));
    if (!w) return;
    if (e.target.closest('[data-ap]')) {
      try {
        const r = await api.post(`/api/pos/waivers/${w.id}/approve`, {}, { quiet: true });
        w.approved = r.approved ? 1 : 0;
        toast(r.approved ? 'تم اعتماد السماح ✅' : 'تم إلغاء الاعتماد', 'ok');
        paint();
      } catch (_) { toast('غير مصرح - المدير فقط يقدر يعتمد', 'err'); }
      return;
    }
    if (e.target.closest('[data-ed]')) { editWaiverModal(w, load); return; }
    if (e.target.closest('[data-dl]')) {
      if (!(await confirmBox(`هل تريد حذف سماح ${w.customer_name || ''} بمبلغ ${money(paidAmt(w), curOf(w))}؟`, { danger: true, okLabel: 'حذف' }))) return;
      try {
        await api.del(`/api/pos/payments/${w.id}`);
        toast('✓ تم حذف السماح', 'ok');
        load();
      } catch (_) { /* ظهر الخطأ */ }
    }
  });
  load();
}

function editWaiverModal(w, after) {
  const inp = 'w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:border-transparent placeholder:text-gray-400 transition-all duration-200 border-gray-300 focus:ring-primary-500';
  const m = pmodal({
    title: 'تعديل السماح',
    size: 'sm',
    body: `<div class="space-y-4">
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">المبلغ الجديد ${curOf(w) === 'USD' ? '($)' : '(د.ع)'}</label><input type="number" step="any" data-a autofocus class="${inp} text-center font-bold" value="${paidAmt(w)}"></div>
      <div class="w-full"><label class="block text-sm font-medium text-gray-700 mb-1">الملاحظة</label><input data-n class="${inp}" value="${esc(w.notes || '')}"></div>
      <div class="flex gap-2 pt-2">${btn('secondary', 'flex-1 py-3', 'إلغاء', 'data-cancel')}${btn('primary', 'flex-1 py-3 font-bold', '✓ حفظ', 'data-ok')}</div></div>`,
  });
  const $ = (s) => m.el.querySelector(s);
  $('[data-ok]').addEventListener('click', async () => {
    setBusy($('[data-ok]'), true);
    try {
      await api.put(`/api/pos/waivers/${w.id}`, { amount: Number($('[data-a]').value), notes: $('[data-n]').value.trim() || w.notes || '' });
      toast('✓ تم تعديل السماح', 'ok');
      m.close();
      after();
    } catch (_) { setBusy($('[data-ok]'), false); }
  });
}

// ═════════════ سجل التعديلات (للأدمن) ═════════════
const EV = {
  CREATE: ['إنشاء', 'bg-green-100 text-green-700'],
  EDIT: ['تعديل', 'bg-blue-100 text-blue-700'],
  SUS: ['⚠️ تعديل مشبوه', 'bg-red-200 text-red-800 font-bold'],
  CANCEL: ['إلغاء', 'bg-red-100 text-red-700'],
  STATUS_CHANGE: ['تغيير حالة', 'bg-yellow-100 text-yellow-700'],
};
async function auditStage() {
  const st = { page: 1, filter: 'all' };
  S.el.innerHTML = `<div class="pos-root min-h-screen bg-slate-50">
    <div class="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 py-3 pos-sticky"><div class="flex items-center gap-3 max-w-7xl mx-auto flex-wrap">
      <button type="button" data-back class="w-10 h-10 bg-slate-100 rounded-lg flex items-center justify-center hover:bg-slate-200">${icon('chevron-right', 'w-5 h-5')}</button>
      <h1 class="text-xl font-bold text-slate-800">سجل التعديلات</h1>
      <span class="text-sm bg-slate-100 text-slate-600 px-3 py-1 rounded-full" data-total>0 تعديل</span>
      <div class="flex gap-1 mr-auto"><button type="button" data-f="all" class="px-3 py-1.5 text-sm rounded-lg border transition-colors">الكل</button><button type="button" data-f="suspicious" class="px-3 py-1.5 text-sm rounded-lg border transition-colors">⚠️ مشبوه</button></div>
    </div></div>
    <div class="px-3 py-3 max-w-7xl mx-auto"><div class="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden" data-body></div></div></div>`;
  const $ = (s) => S.el.querySelector(s);
  $('[data-back]').addEventListener('click', () => S.ctx.navigate('pos'));
  const load = async () => {
    if (!$('[data-body]')) return;
    $('[data-body]').innerHTML = `<div class="flex items-center justify-center py-16">${spin('w-10 h-10 text-primary-500')}</div>`;
    let d;
    try { d = await api.get(`/api/pos/audit?page=${st.page}&filter=${st.filter}`); } catch (_) { return; }
    if (!$('[data-body]')) return;
    $('[data-total]').textContent = `${d.total} تعديل`;
    S.el.querySelectorAll('[data-f]').forEach((b) => {
      const on = b.dataset.f === st.filter;
      b.className = `px-3 py-1.5 text-sm rounded-lg border transition-colors ${b.dataset.f === 'all'
        ? (on ? 'bg-slate-700 text-white border-slate-700' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50')
        : (on ? 'bg-red-600 text-white border-red-600' : 'bg-white text-red-600 border-red-300 hover:bg-red-50')}`;
      if (b.dataset.f === 'suspicious') b.textContent = `⚠️ مشبوه${d.suspicious ? ` (${d.suspicious})` : ''}`;
    });
    const pages = Math.ceil(d.total / 50);
    const th = (t, cls = '') => `<th class="px-3 py-2 text-right text-slate-600 ${cls}">${t}</th>`;
    $('[data-body]').innerHTML = !d.rows.length ? `<div class="flex flex-col items-center justify-center py-16 text-slate-300"><p class="text-slate-500 font-medium">${st.filter === 'suspicious' ? 'لا توجد تعديلات مشبوهة' : 'لا توجد تعديلات'}</p></div>`
      : `<div class="overflow-x-auto"><table class="w-full text-sm"><thead class="bg-slate-50 border-b"><tr>
        ${th('التاريخ')}${th('الموظف')}${th('العملية')}${th('الفاتورة')}${th('الزبون')}${th('المنتج')}${th('الكمية')}${th('المبلغ')}${th('الحالة')}${th('ملاحظة', 'min-w-[250px]')}</tr></thead>
      <tbody>${d.rows.map((r) => {
    const t = r.suspicious ? 'SUS' : (r.type === 'STATUS_CHANGE' && r.to_status === 'CANCELLED' ? 'CANCEL' : r.type);
    const [label, color] = EV[t] || [r.type, 'bg-gray-100 text-gray-700'];
    const stl = (s) => (STATUS[s] || [s])[0];
    const status = r.from_status && r.to_status && r.from_status !== r.to_status ? `${stl(r.from_status)} → ${stl(r.to_status)}` : (r.to_status ? stl(r.to_status) : '-');
    return `<tr class="border-b hover:bg-slate-50 ${r.suspicious ? 'bg-red-50' : ''}">
        <td class="px-3 py-2 text-xs text-slate-500 whitespace-nowrap">${toDate(r.created_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</td>
        <td class="px-3 py-2 font-medium ${r.suspicious ? 'text-red-700' : ''}">${esc(r.created_by_name || '-')}</td>
        <td class="px-3 py-2"><span class="px-2 py-0.5 rounded text-xs font-medium ${color}">${label}</span></td>
        <td class="px-3 py-2 font-mono text-primary-600">${esc(r.order_code || '-')}</td>
        <td class="px-3 py-2 text-slate-700">${esc(r.customer_name || r.customer_phone || '-')}</td>
        <td class="px-3 py-2 text-slate-600 max-w-[150px] truncate">${esc(r.product_name || '-')}</td>
        <td class="px-3 py-2 text-center font-bold">${r.is_piece_sale ? `${r.total_pieces}ق` : (r.qty || '-')}</td>
        <td class="px-3 py-2 font-bold text-slate-800 whitespace-nowrap">${r.currency === 'USD' ? money(r.total_cur, 'USD') : money(r.total_iqd, 'IQD')}</td>
        <td class="px-3 py-2 text-xs whitespace-nowrap">${esc(status)}</td>
        <td class="px-3 py-2 text-sm min-w-[250px] whitespace-pre-wrap ${r.suspicious ? 'text-red-700 font-medium' : 'text-slate-600'}">${esc(r.note || '-')}</td></tr>`;
  }).join('')}</tbody></table></div>
      ${d.total > 50 ? `<div class="flex items-center justify-between p-3 border-t"><span class="text-sm text-slate-500">صفحة ${st.page} / ${pages}</span><div class="flex gap-2">
        <button type="button" data-pg="-1" ${st.page <= 1 ? 'disabled' : ''} class="px-3 py-1 text-sm border rounded-lg disabled:opacity-30 hover:bg-slate-50">السابق</button>
        <button type="button" data-pg="1" ${st.page >= pages ? 'disabled' : ''} class="px-3 py-1 text-sm border rounded-lg disabled:opacity-30 hover:bg-slate-50">التالي</button></div></div>` : ''}`;
    S.el.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => { st.page += Number(b.dataset.pg); load(); }));
  };
  S.el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { st.filter = b.dataset.f; st.page = 1; load(); }));
  load();
}

// ═════════════ الطباعة (نفس قوالب البرنامج الحالي، باسم المحل من الإعدادات وبلا صور) ═════════════
function company() {
  return { name: S.ctx.state.company || S.ctx.state.settings.company_name || '', phone: S.ctx.state.settings.company_phone || '' };
}

// المبلغ كتابةً: دينار، أو دولار وسنت
function amountWords(num, cur) {
  if (cur !== 'USD') return numberToArabic(Math.round(num)); // eslint-disable-line no-use-before-define
  const cents = Math.round(Math.abs(Number(num) || 0) * 100);
  const part = (n, [one, two, few, many, hundred]) => {
    if (n === 1) return one;
    if (n === 2) return two;
    const t = n % 100;
    const words = numberToArabic(n).replace(/ دينار$/, ''); // eslint-disable-line no-use-before-define
    return `${words} ${t >= 3 && t <= 10 ? few : t >= 11 ? many : hundred}`;
  };
  const d = Math.floor(cents / 100);
  const c = cents % 100;
  const s = [d || !c ? (d ? part(d, ['دولار واحد', 'دولاران', 'دولارات', 'دولاراً', 'دولار']) : 'صفر دولار') : '', c ? part(c, ['سنت واحد', 'سنتان', 'سنتات', 'سنتاً', 'سنت']) : ''].filter(Boolean).join(' و');
  return `${num < 0 ? 'سالب ' : ''}${s}`;
}

function numberToArabic(num) {
  if (!num) return 'صفر دينار';
  const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];
  const below1000 = (n) => {
    const t = n % 100;
    const low = t < 20 ? ones[t] : [ones[t % 10], tens[Math.floor(t / 10)]].filter(Boolean).join(' و');
    return [hundreds[Math.floor(n / 100)], low].filter(Boolean).join(' و');
  };
  // العدد مع تمييزه: 1 ألف · 2 ألفان · 3–10 آلاف · 11–99 ألفاً · 100 ألف
  const scale = (n, [one, two, few, many]) => {
    if (n === 1) return one;
    if (n === 2) return two;
    const t = n % 100;
    return `${below1000(n)} ${t >= 3 && t <= 10 ? few : t >= 11 ? many : one}`;
  };
  const n0 = Math.abs(Math.round(num));
  const part = (d) => Math.floor(n0 / d) % 1000;
  const r = [
    part(1e9) && scale(part(1e9), ['مليار', 'ملياران', 'مليارات', 'ملياراً']),
    part(1e6) && scale(part(1e6), ['مليون', 'مليونان', 'ملايين', 'مليوناً']),
    part(1e3) && scale(part(1e3), ['ألف', 'ألفان', 'آلاف', 'ألفاً']),
    part(1) && below1000(part(1)),
  ].filter(Boolean).join(' و');
  const words = `${num < 0 ? 'سالب ' : ''}${r} دينار`;
  // الإضافة: مئتا ألف، ألفا دينار، خمسة عشر ألف دينار
  return words.replace(/مئتان (?=ألف|مليون|مليار|دينار)/g, 'مئتا ').replace(/(ألف|مليون|مليار)ان دينار$/, '$1ا دينار').replace(/(ألف|مليون|مليار)اً دينار$/, '$1 دينار');
}

// سطر الدعم أسفل المطبوعات: ظاهر افتراضياً، ويطفئه صاحب المحل من الإعدادات
function supportLine() {
  return S.ctx.state.settings.support_line === '0' ? '' : '<div style="text-align:center;color:#999;font-size:9.5px;margin-top:3px">برنامج مجاني بدعم من لافا تولز</div>';
}

function printWin(title, css, body) {
  const w = window.open('', '_blank');
  if (!w) { toast('اسمح بالنوافذ المنبثقة للطباعة', 'warn'); return; }
  w.document.write(`<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"><title>${esc(title)}</title><link rel="stylesheet" href="${location.origin}/css/font.css"><style>${css}</style></head><body>${body}<script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

const INV_CSS = `*{margin:0;padding:0;box-sizing:border-box}
  body{font-family:Cairo,sans-serif;padding:14px 20px;max-width:780px;margin:auto;color:#111;font-size:12px}
  .header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #1976d2;padding-bottom:8px;margin-bottom:10px}
  .logo{font-size:20px;font-weight:700;color:#1976d2}
  .header-right{text-align:left;font-size:11px;color:#555;line-height:1.5}
  .info-row{display:flex;gap:8px;margin-bottom:10px}
  .info-box{flex:1;background:#f7f9fc;border:1px solid #e0e8f0;border-radius:6px;padding:5px 10px}
  .info-box small{color:#888;font-size:10px;display:block}
  .info-box strong{font-size:12px;color:#222}
  table{width:100%;border-collapse:collapse;margin-bottom:10px;font-size:11.5px}
  thead tr{background:#1976d2;color:#fff}
  th{padding:5px 8px;text-align:right;font-weight:600}
  td{padding:4px 8px;border-bottom:1px solid #eee}
  tr:nth-child(even) td{background:#fafbfc}
  .summary-box{background:#e8f5e9;border-radius:6px;padding:5px 12px;text-align:center;font-weight:700;font-size:12px;margin-bottom:8px}
  .total-section{border:2px solid #1976d2;border-radius:8px;padding:8px 14px;margin-bottom:10px}
  .total-row{display:flex;justify-content:space-between;align-items:center;margin-bottom:3px}
  .total-amount{font-size:18px;font-weight:700;color:#1976d2}
  .total-words{font-size:11.5px;color:#444;border-top:1px dashed #bbb;padding-top:5px;margin-top:5px;text-align:center}
  .footer{text-align:center;color:#888;font-size:11px;margin-top:10px;border-top:1px solid #eee;padding-top:8px}`;

function invHeader(date, no) {
  const co = company();
  return `<div class="header"><div class="logo">${esc(co.name)}</div><div class="header-right">
    ${co.phone ? `<div>📞 ${esc(co.phone)}</div>` : ''}<div>التاريخ: ${esc(date)}</div><div>رقم الفاتورة: <strong>${esc(no)}</strong></div></div></div>`;
}
function invFooter() {
  const co = company();
  const note = S.ctx.state.settings.invoice_note || '';
  return `${note ? `<div style="text-align:center;color:#555;font-size:11px;margin-top:6px">${esc(note)}</div>` : ''}<div class="footer">شكراً لتعاملكم مع ${esc(co.name)}${co.phone ? ` | ${esc(co.phone)}` : ''}</div>${supportLine()}`;
}
const ROW_TH = '<thead><tr><th>#</th><th>الإجمالي</th><th>المنتج</th><th>SKU</th><th>سعر الكارتون</th><th>سعر المفرد</th><th>كمية (ك)</th><th>تعبئة</th><th>القطع</th></tr></thead>';
const lineTr = (i, total, name, sku, cartonPrice, piecePrice, qty, pack, pieces, cur) => `<tr><td>${i}</td><td><strong>${amt(total, cur)}</strong></td><td><strong>${esc(name || '-')}</strong></td><td>${esc(sku || '-')}</td>
  <td>${cartonPrice === null ? '-' : `${fmtA(cartonPrice)}${cur === 'USD' ? '$' : ''}`}</td><td>${fmtA(piecePrice)}${cur === 'USD' ? '$' : ''}</td><td>${qty === 0 ? '-' : qty}</td><td>${pack}</td><td style="${pieces > 0 ? 'color:#e65100;font-weight:700' : ''}">${pieces > 0 ? `${pieces} قطعة` : '-'}</td></tr>`;

function printInvoiceGroup(g, c) {
  const { currency } = g;
  const owes = Number(c.balance_iqd) > 0 || Number(c.balance_usd) > 0;
  const lines = g.lines.filter((l) => l.status !== 'CANCELLED').sort((a, b) => a.order_code - b.order_code);
  const totalCartons = lines.reduce((s, l) => s + (l.pack_size > 1 && !l.is_piece_sale ? Number(l.qty || 0) : 0), 0);
  const totalPcs = lines.reduce((s, l) => s + (l.is_piece_sale ? Number(l.total_pieces || 0) : l.pack_size > 1 ? 0 : Number(l.qty || 0)), 0);
  const body = `${invHeader(fDate(g.created_at), `#${g.order_code}`)}
    <div class="info-row"><div class="info-box"><small>الزبون</small><strong>${esc(c.name || '-')}</strong></div>
      ${c.phone && c.id !== WALKIN ? `<div class="info-box"><small>الهاتف</small><strong dir="ltr">${esc(c.phone)}</strong></div>` : ''}
      <div class="info-box"><small>عدد الأصناف</small><strong>${lines.length} صنف</strong></div></div>
    <table>${ROW_TH}<tbody>${lines.map((l, i) => {
    const ps = Number(l.pack_size) || 1;
    const { unit } = l.money;
    return lineTr(i + 1, l.money.total, l.product_name, l.sku, l.is_piece_sale ? null : unit, ps > 1 ? (currency === 'USD' ? r3 : Math.round)(unit / ps) : unit,
      l.is_piece_sale ? 0 : l.qty, ps, l.is_piece_sale ? l.total_pieces : 0, currency);
  }).join('')}</tbody></table>
    ${g.note ? `<div style="background:#fff8e1;border:1px solid #ffe082;border-radius:6px;padding:5px 12px;margin-bottom:8px;font-size:12px"><strong>📝 ملاحظة:</strong> ${esc(g.note)}</div>` : ''}
    <div class="summary-box">📦 كراتين: ${totalCartons} | قطع مفردة: ${totalPcs}</div>
    <div class="total-section"><div class="total-row"><span style="font-size:16px;font-weight:600">الإجمالي الكلي:</span><span class="total-amount">${money(g.total, currency)}</span></div>
      <div class="total-words">✍️ ${amountWords(g.total, currency)}</div>
      ${c.id === WALKIN ? '' : `<div class="total-row" style="margin-top:6px;font-size:12px;color:${owes ? '#c62828' : '#2e7d32'}"><span>الدين الكلي:</span><strong>${both(c.balance_iqd, c.balance_usd)}</strong></div>`}</div>
    ${invFooter()}`;
  printWin(`فاتورة ${g.order_code}`, INV_CSS, body);
}

function printCart() {
  if (!INV || !INV.cart.length) return;
  const c = INV.customer;
  const t = totals();
  const cart = INV.cart.filter((it) => Number(it.qty) > 0);
  const totalCartons = cart.reduce((s, it) => s + (it.mode !== 'piece' && it.pack_size > 1 ? it.qty : 0), 0);
  const totalPcs = cart.reduce((s, it) => s + (it.mode === 'piece' || it.pack_size <= 1 ? it.qty : 0), 0);
  const no = INV.editing ? `#${INV.editing.order_code}` : `INV-${Date.now().toString().slice(-8)}`;
  const body = `${invHeader(new Date().toLocaleDateString('en-GB'), no)}
    <div class="info-row"><div class="info-box"><small>الزبون</small><strong>${esc(c.name || '-')}</strong></div>
      ${c.phone && c.id !== WALKIN ? `<div class="info-box"><small>الهاتف</small><strong dir="ltr">${esc(c.phone)}</strong></div>` : ''}
      <div class="info-box"><small>عدد الأصناف</small><strong>${cart.length} صنف</strong></div>
      <div class="info-box"><small>النوع</small><strong>${INV.pt === 'CASH' ? '💵 نقدي' : '📝 آجل'}</strong></div></div>
    <table>${ROW_TH}<tbody>${cart.map((it, i) => {
    const op = Number(it.product.pack_size) || 1;
    const pieceP = it.mode === 'piece' ? it.unit_price : (op > 1 ? (isUsd() ? r3 : Math.round)(it.unit_price / op) : it.unit_price);
    return lineTr(i + 1, lineTot(it), it.product.name, it.product.sku, it.mode === 'piece' ? null : it.unit_price, pieceP,
      it.mode === 'piece' ? 0 : it.qty, it.pack_size, it.mode === 'piece' ? it.qty : 0, INV.cur);
  }).join('')}</tbody></table>
    ${INV.note ? `<div style="background:#fff8e1;border:1px solid #ffe082;border-radius:6px;padding:5px 12px;margin-bottom:8px;font-size:12px"><strong>📝 ملاحظة:</strong> ${esc(INV.note)}</div>` : ''}
    <div class="summary-box">📦 كراتين: ${totalCartons} | قطع مفردة: ${totalPcs}</div>
    <div class="total-section">
      ${INV.disc > 0 ? `<div class="total-row" style="font-size:12px;color:#c62828"><span>المجموع:</span><span>${money(t.subtotal, INV.cur)}</span></div><div class="total-row" style="font-size:12px;color:#c62828"><span>الخصم:</span><span>-${money(INV.disc, INV.cur)}</span></div>` : ''}
      <div class="total-row"><span style="font-size:16px;font-weight:600">الإجمالي الكلي:</span><span class="total-amount">${money(t.total, INV.cur)}</span></div>
      <div class="total-words">✍️ ${amountWords(t.total, INV.cur)}</div>
      ${INV.pt === 'CREDIT' && !INV.editing ? `<div class="total-row" style="margin-top:6px;font-size:12px;color:#e65100"><span>الرصيد الجديد:</span><strong>${both(INV.bal.IQD + (isUsd() ? 0 : t.total), r2(INV.bal.USD + (isUsd() ? t.total : 0)))}</strong></div>`
    : INV.walkin ? '' : `<div class="total-row" style="margin-top:6px;font-size:12px;color:${INV.bal.IQD > 0 || INV.bal.USD > 0 ? '#c62828' : '#2e7d32'}"><span>الدين الكلي:</span><strong>${both(INV.bal.IQD, INV.bal.USD)}</strong></div>`}
    </div>${invFooter()}`;
  printWin(`فاتورة ${no}`, INV_CSS, body);
}

function printStatement(c, groups) {
  const rows = [];
  [...groups].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).forEach((g) => {
    g.lines.filter((l) => l.status !== 'CANCELLED').sort((a, b) => a.order_code - b.order_code).forEach((l) => rows.push({ g, l }));
  });
  const co = company();
  const css = `*{margin:0;padding:0;box-sizing:border-box}body{font-family:Cairo,sans-serif;padding:20px;max-width:900px;margin:auto}
    .h{text-align:center;border-bottom:3px solid #1976d2;padding-bottom:15px;margin-bottom:20px}
    .c{background:#e3f2fd;padding:15px;border-radius:8px;margin-bottom:20px}
    table{width:100%;border-collapse:collapse}th{background:#1976d2;color:#fff;padding:12px}
    td{padding:10px;border-bottom:1px solid #ddd}.b{font-size:24px;text-align:center;padding:20px;background:#ffebee;border-radius:8px;margin-top:20px;color:#c62828;font-weight:bold}
    .paid{color:#2e7d32}.unpaid{color:#c62828}`;
  const body = `<div class="h"><h1 style="font-size:28px;color:#1976d2">كشف حساب</h1><p>${esc(co.name)} - ${new Date().toLocaleDateString('en-GB')}</p></div>
    <div class="c"><h2 style="margin-bottom:10px">${esc(c.name || '')}</h2><p>📞 ${esc(c.phone || '-')}</p></div>
    <table><thead><tr><th>التاريخ</th><th>الرقم</th><th>المنتج</th><th>الكمية</th><th>المبلغ</th><th>الحالة</th></tr></thead><tbody>
    ${rows.map(({ g, l }) => `<tr><td>${fDate(l.created_at)}</td><td>#${esc(l.order_code)}</td><td>${esc(l.product_name || '-')}</td><td>${l.is_piece_sale ? `${l.total_pieces} قطعة` : l.qty}</td>
      <td>${amt(l.money.total, g.currency)}</td><td class="${g.status === 'PAID' ? 'paid' : 'unpaid'}">${g.status === 'PAID' ? '✓ مدفوع' : '○ مستحق'}</td></tr>`).join('')}
    </tbody></table><div class="b">الرصيد المستحق: ${both(c.balance_iqd, c.balance_usd)}</div>${supportLine()}`;
  printWin('كشف حساب', css, body);
}

// السند بالمبلغ المقبوض فعلاً وبعملته، وإن كان على ذمة بعملة أخرى يُذكر كم نقص منها
function printPaymentReceipt(p, c) {
  const cur = p.currency === 'USD' ? 'USD' : 'IQD';
  const val = Number(cur === 'USD' ? p.amount_currency : p.amount_iqd) || 0;
  const debt = curOf(p);
  const owes = Number(c.balance_iqd) > 0 || Number(c.balance_usd) > 0;
  const neg = val < 0;
  const isW = !!p.is_waiver || !!(p.notes && p.notes.includes('سماح'));
  const title = isW ? 'سند سماح' : neg ? 'سند فرق فاتورة' : 'سند قبض';
  const accent = isW ? '#c2185b' : neg ? '#c62828' : '#2e7d32';
  const bg = isW ? '#fce4ec' : neg ? '#ffebee' : '#e8f5e9';
  const abs = Math.abs(val);
  const co = company();
  const d = toDate(p.at);
  const css = `*{margin:0;padding:0;box-sizing:border-box}
    body{font-family:Cairo,sans-serif;padding:24px 28px;max-width:720px;margin:auto;color:#111;font-size:13px}
    .header{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid ${accent};padding-bottom:10px;margin-bottom:14px}
    .logo{font-size:22px;font-weight:900;color:${accent}}
    .header-right{text-align:left;font-size:11px;color:#555;line-height:1.6}
    .title-bar{background:${accent};color:#fff;padding:10px 16px;border-radius:8px;text-align:center;font-size:20px;font-weight:900;margin-bottom:14px;letter-spacing:1px}
    .info-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px}
    .info-box{background:#f7f9fc;border:1px solid #e0e8f0;border-radius:8px;padding:8px 14px}
    .info-box small{color:#888;font-size:10.5px;display:block;margin-bottom:2px}
    .info-box strong{font-size:13px;color:#222}
    .amount-box{background:${bg};border:2px solid ${accent};border-radius:10px;padding:14px 18px;text-align:center;margin-bottom:14px}
    .amount-label{font-size:13px;color:#555;margin-bottom:4px}
    .amount-num{font-size:30px;font-weight:900;color:${accent}}
    .amount-words{font-size:12px;color:#444;border-top:1px dashed ${accent};padding-top:8px;margin-top:8px}
    .note-box{background:#fff8e1;border:1px solid #ffe082;border-radius:8px;padding:8px 14px;margin-bottom:14px;font-size:12px}
    .balance-row{display:flex;justify-content:space-between;background:#f5f5f5;border-radius:8px;padding:10px 16px;margin-bottom:14px;font-size:13px;font-weight:700}
    .sign-row{display:flex;justify-content:space-between;margin-top:40px;gap:30px}
    .sign-box{flex:1;text-align:center;border-top:1px solid #999;padding-top:6px;font-size:12px;color:#555}
    .footer{text-align:center;color:#888;font-size:11px;margin-top:18px;border-top:1px solid #eee;padding-top:8px}`;
  const body = `<div class="header"><div class="logo">${esc(co.name)}</div><div class="header-right">${co.phone ? `<div>📞 ${esc(co.phone)}</div>` : ''}
      <div>التاريخ: ${d.toLocaleDateString('en-GB')} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</div><div>رقم السند: <strong>RCP-${p.id}</strong></div></div></div>
    <div class="title-bar">${title}</div>
    <div class="info-grid">
      <div class="info-box"><small>اسم الزبون</small><strong>${esc(c.name || '-')}</strong></div>
      <div class="info-box"><small>رقم الهاتف</small><strong dir="ltr">${esc(c.phone || '-')}</strong></div>
      <div class="info-box"><small>المُستلم</small><strong>${esc(p.user_name || '-')}</strong></div>
      <div class="info-box"><small>طريقة الاستلام</small><strong>${isW ? 'سماح / إعفاء' : neg ? 'فرق فاتورة' : (cur !== debt ? `نقدي — ينقص ${money(Math.abs(paidAmt(p)), debt)} من ${debt === 'USD' ? 'ذمة الدولار' : 'ذمة الدينار'}` : 'نقدي')}</strong></div>
    </div>
    <div class="amount-box"><div class="amount-label">${neg ? 'المبلغ المدفوع للزبون' : 'المبلغ المستلم'}</div><div class="amount-num">${money(abs, cur)}</div><div class="amount-words">✍️ ${amountWords(abs, cur)} فقط لا غير</div></div>
    ${p.notes ? `<div class="note-box"><strong>📝 ملاحظة:</strong> ${esc(p.notes)}</div>` : ''}
    <div class="balance-row"><span>الرصيد المستحق:</span><strong style="color:${owes ? '#c62828' : '#2e7d32'}">${both(c.balance_iqd, c.balance_usd)}</strong></div>
    <div class="sign-row"><div class="sign-box">توقيع المُستلم</div><div class="sign-box">توقيع الزبون</div></div>
    <div class="footer">شكراً لتعاملكم مع ${esc(co.name)}${co.phone ? ` | ${esc(co.phone)}` : ''}</div>${supportLine()}`;
  printWin(`${title} RCP-${p.id}`, css, body);
}

return { render, snapshot, show };
}
