// © 2026 Lava Tools — MIT License (see LICENSE)
// المشتريات — نفس صفحة المشتريات بالبرنامج الحالي:
// فواتير الشراء (الفلاتر، المطلوب، حالة الدفع الفعلية، المخزن المستهدف، الرصيد السابق، الإجراءات، المجاميع والصفحات)،
// الموردون (بطاقات بالذمة والترتيب)، المدفوعات، سجل السماح (اعتماد المدير)، سجلات التغييرات، وطلبية مورد من النواقص.
import { api, qs } from '../api.js';
import { esc, toast } from '../ui.js';
import { btn, twModal, closeModals } from '../tw.js';
import {
  ic, money, ltr, dateEN, timeEN, todayISO, badge, card, empty, tabsHtml, store,
  loadSuppliers, loadWarehouses, loadProducts, loadRate, loadBoxes, computeShortage,
} from '../purchases/util.js';
import { supplierModal, supplierDetailsModal } from '../purchases/suppliers.js';
import { quickPayModal, quickPayForSupplier, paymentsModal } from '../purchases/payments.js';
import { invoiceDetailsModal, receiptModal } from '../purchases/details.js';
import { invoiceFormModal } from '../purchases/form.js';

const PER_PAGE = 50;
const TABS = [
  { id: 'invoices', label: 'فواتير الشراء' },
  { id: 'suppliers', label: 'الموردين' },
  { id: 'payments', label: 'المدفوعات' },
  { id: 'discounts', label: 'سجل السماح' },
  { id: 'audit', label: 'سجلات التغييرات' },
];
const ACTIONS = {
  CREATE: ['إنشاء', 'bg-green-100 text-green-700'],
  UPDATE: ['تعديل', 'bg-blue-100 text-blue-700'],
  CONFIRM: ['تأكيد', 'bg-purple-100 text-purple-700'],
  DELETE: ['حذف', 'bg-red-100 text-red-700'],
  PAY: ['دفع', 'bg-yellow-100 text-yellow-700'],
};
const TH = 'px-3 py-3 text-right text-sm font-medium text-gray-700';
const TH4 = 'px-4 py-3 text-right text-sm font-medium text-gray-700';
const spinLg = `<div class="flex items-center justify-center py-12">${ic('loader-2', 'animate-spin text-primary-600 w-8 h-8')}</div>`;
let S = null;

// آخر 15 يوم افتراضياً
function defaultDates() {
  const to = new Date();
  const from = new Date();
  from.setDate(to.getDate() - 15);
  return { from: todayISO(from), to: todayISO(to) };
}

export function destroy() {
  if (!S) return;
  S.dead = true;
  S.cleanups.forEach((f) => { try { f(); } catch (_) { /* ignore */ } });
  S = null;
}

// الرجوع للصفحة من تبويب: نفس الفلاتر والمكان، ببيانات جديدة
export function resume() {
  fetchData();
  if (S.tab === 'payments' || S.tab === 'discounts') fetchPaymentsData();
  if (S.tab === 'audit') fetchAuditLog();
}

export async function render(el, ctx) {
  destroy();
  const d = defaultDates();
  S = {
    el,
    ctx,
    isAdmin: ctx.can('admin'),
    tab: 'invoices',
    dead: false,
    cleanups: [],
    loading: true,
    refreshing: false,
    seq: 0,
    invoices: [],
    total: 0,
    totals: {
      sum_total_iqd: 0, sum_total_usd: 0, sum_paid_iqd: 0, sum_paid_usd: 0,
    },
    page: 1,
    f: {
      supplier: '', supText: '', supOpen: false, status: '', payment: '', search: '', from: d.from, to: d.to,
    },
    supSort: 'desc',
    supSearch: '',
    payments: null,
    discounts: null,
    audit: null,
  };
  el.innerHTML = `<div class="space-y-6">
    <div class="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
      <h1 class="text-lg md:text-2xl font-bold text-gray-900">المشتريات</h1>
      <div class="flex items-center gap-2 flex-wrap w-full md:w-auto">
        ${btn('secondary', 'md', `${ic('users', 'w-5 h-5')}إضافة مورد`, 'data-addsup')}
        ${btn('secondary', 'md', `${ic('alert-circle', 'w-5 h-5 text-red-600')}نواقص مورد`, 'data-negsup')}
        ${btn('secondary', 'md', `${ic('package', 'w-5 h-5 text-green-600')}الفاتورة الأساسية`, 'data-baseinv style="display:none" title="بضاعتك الموجودة في المحل، بلا دين"')}
        ${btn('primary', 'md', `${ic('plus', 'w-5 h-5')}فاتورة شراء`, 'data-newinv')}
      </div></div>
    <div data-tabs></div>
    <div data-refreshing></div>
    <div data-body></div></div>`;
  const q = (s) => el.querySelector(s);
  q('[data-addsup]').addEventListener('click', async () => { await loadBoxes().catch(() => {}); supplierModal(null, () => fetchData()); });
  q('[data-negsup]').addEventListener('click', openNegSupplierPicker);
  q('[data-newinv]').addEventListener('click', () => openNewInvoice());
  q('[data-baseinv]').addEventListener('click', openBaseInvoice);
  // إغلاق قائمة التاجر عند النقر خارجها
  const outside = (e) => {
    if (!S || !S.f.supOpen) return;
    const wrap = S.el.querySelector('[data-supwrap]');
    if (wrap && wrap.contains(e.target)) return;
    S.f.supOpen = false;
    drawSupDropdown();
  };
  document.addEventListener('click', outside);
  S.cleanups.push(() => document.removeEventListener('click', outside));
  const saved = (e) => (e.detail.isNew ? afterNewInvoice() : fetchData());
  const printed = (e) => afterPrinted(e.detail.id);
  window.addEventListener('purchase-saved', saved);
  window.addEventListener('purchase-printed', printed);
  S.cleanups.push(() => { window.removeEventListener('purchase-saved', saved); window.removeEventListener('purchase-printed', printed); });
  drawTabs();
  drawTab();
  loadWarehouses().then(() => { if (S && S.tab === 'invoices') drawInvoiceTable(); }).catch(() => {});
  await fetchData();
}

function drawTabs() {
  const box = S.el.querySelector('[data-tabs]');
  box.innerHTML = tabsHtml(TABS, S.tab);
  box.querySelectorAll('[data-ptab]').forEach((b) => b.addEventListener('click', () => {
    S.tab = b.dataset.ptab;
    drawTabs();
    drawTab();
    if (S.tab === 'payments' || S.tab === 'discounts') fetchPaymentsData();
    if (S.tab === 'audit') fetchAuditLog();
  }));
}

function setRefreshing(on) {
  S.refreshing = on;
  const box = S.el.querySelector('[data-refreshing]');
  if (!box) return;
  box.innerHTML = on && !S.loading ? `<div class="flex items-center gap-2 text-xs text-gray-500 -mt-2">${ic('loader-2', 'animate-spin text-primary-600 w-4 h-4')}<span>جارٍ التحديث…</span></div>` : '';
  box.classList.toggle('hidden', !(on && !S.loading));
}

// ===== جلب البيانات =====
async function fetchData() {
  if (!S) return;
  const seq = ++S.seq;
  if (!S.loading) setRefreshing(true);
  try {
    const params = qs({
      supplier_id: S.f.supplier || undefined,
      status: S.f.status || undefined,
      payment: S.f.payment || undefined,
      search: S.f.search.trim() || undefined,
      from: S.f.from || undefined,
      to: S.f.to || undefined,
      limit: PER_PAGE,
      offset: (S.page - 1) * PER_PAGE,
    });
    const [list] = await Promise.all([api.get(`/api/purchases${params}`, { quiet: true }), loadSuppliers(), loadRate()]);
    if (!S || S.dead || seq !== S.seq) return;
    S.invoices = list.rows || [];
    const bb = S.el.querySelector('[data-baseinv]');
    if (bb) bb.style.display = baseSupplier() ? '' : 'none';
    S.total = list.total_count || 0;
    S.totals = {
      sum_total_iqd: list.sum_total_iqd || 0, sum_total_usd: list.sum_total_usd || 0, sum_paid_iqd: list.sum_paid_iqd || 0, sum_paid_usd: list.sum_paid_usd || 0,
    };
  } catch (_) {
    if (S && !S.dead && seq === S.seq) toast('خطأ في جلب البيانات', 'err');
  } finally {
    if (S && !S.dead && seq === S.seq) {
      S.loading = false;
      setRefreshing(false);
      if (S.tab === 'invoices') {
        if (!S.el.querySelector('[data-itable]')) drawTab(); else { drawInvoiceTable(); drawFilterExtras(); }
      } else if (S.tab === 'suppliers') drawTab();
    }
  }
}

async function fetchPaymentsData() {
  try {
    const [p, d] = await Promise.all([api.get('/api/supplier-payments?kind=payment&limit=100', { quiet: true }), api.get('/api/supplier-payments?kind=discount&limit=100', { quiet: true })]);
    if (!S || S.dead) return;
    S.payments = p.rows || [];
    S.discounts = d.rows || [];
  } catch (e) {
    console.error('Payments data error:', e);
    if (S && !S.dead) { S.payments = S.payments || []; S.discounts = S.discounts || []; }
  }
  if (S && !S.dead && (S.tab === 'payments' || S.tab === 'discounts')) drawTab();
}

async function fetchAuditLog() {
  S.audit = null;
  if (S.tab === 'audit') drawTab();
  try {
    const d = await api.get('/api/purchases/audit-log?limit=100', { quiet: true });
    if (!S || S.dead) return;
    S.audit = d.rows || [];
  } catch (e) {
    console.error('Audit log error:', e);
    if (S && !S.dead) S.audit = [];
  }
  if (S && !S.dead && S.tab === 'audit') drawTab();
}

function drawTab() {
  const body = S.el.querySelector('[data-body]');
  if (S.loading) { body.innerHTML = spinLg; return; }
  if (S.tab === 'invoices') { drawInvoicesShell(body); return; }
  if (S.tab === 'suppliers') { drawSuppliers(body); return; }
  if (S.tab === 'discounts') { drawDiscounts(body); return; }
  if (S.tab === 'audit') { drawAudit(body); return; }
  drawPayments(body);
}

// ===== تبويب فواتير الشراء =====
const supFiltered = (term) => store.suppliers.filter((s) => s.name.toLowerCase().includes(term.toLowerCase()) || String(s.supplier_code || '').toLowerCase().includes(term.toLowerCase()));

function drawInvoicesShell(body) {
  const lbl = (t) => `<label class="block text-xs font-medium text-gray-600 mb-1">${t}</label>`;
  body.innerHTML = card(`<div class="p-4 border-b border-gray-200 bg-gray-50"><div class="flex flex-wrap items-end gap-2 md:gap-4" data-fbar>
      <div class="relative" data-supwrap>${lbl('التاجر')}
        <input type="text" data-fsup value="${esc(S.f.supText)}" placeholder="ابحث عن تاجر..." class="px-3 py-1.5 border border-gray-300 rounded-lg text-sm w-48">
        <div data-supdd></div><div data-supx></div></div>
      <div>${lbl('رقم الفاتورة / كود الاستلام')}
        <input type="text" data-fsearch value="${esc(S.f.search)}" placeholder="601 أو كود الاستلام" class="px-3 py-1.5 border border-gray-300 rounded-lg text-sm w-44"></div>
      <div>${lbl('من تاريخ')}<input type="date" data-ffrom value="${esc(S.f.from)}" class="px-3 py-1.5 border border-gray-300 rounded-lg text-sm"></div>
      <div>${lbl('إلى تاريخ')}<input type="date" data-fto value="${esc(S.f.to)}" class="px-3 py-1.5 border border-gray-300 rounded-lg text-sm"></div>
      <div>${lbl('الحالة')}<select data-fstatus class="px-3 py-1.5 border border-gray-300 rounded-lg text-sm">
        <option value="">الكل</option><option value="DRAFT" ${S.f.status === 'DRAFT' ? 'selected' : ''}>مسودة</option><option value="CONFIRMED" ${S.f.status === 'CONFIRMED' ? 'selected' : ''}>مؤكدة</option></select></div>
      <div>${lbl('الدفع')}<select data-fpay class="px-3 py-1.5 border border-gray-300 rounded-lg text-sm">
        <option value="">الكل</option><option value="UNPAID" ${S.f.payment === 'UNPAID' ? 'selected' : ''}>غير مدفوع</option><option value="PARTIAL" ${S.f.payment === 'PARTIAL' ? 'selected' : ''}>جزئي</option><option value="PAID" ${S.f.payment === 'PAID' ? 'selected' : ''}>مدفوع</option></select></div>
      <div class="mr-auto flex gap-3 shrink-0 pb-1" data-due></div>
    </div></div><div data-itable></div>`, 'none');
  const q = (s) => body.querySelector(s);
  const go = () => { S.page = 1; fetchData(); };
  let tSearch = null;
  const sup = q('[data-fsup]');
  sup.addEventListener('input', () => {
    S.f.supText = sup.value;
    S.f.supOpen = true;
    if (!sup.value && S.f.supplier) { S.f.supplier = ''; drawFilterExtras(); go(); }
    drawSupDropdown();
  });
  sup.addEventListener('focus', () => { S.f.supOpen = true; drawSupDropdown(); });
  q('[data-fsearch]').addEventListener('input', (e) => {
    S.f.search = e.target.value;
    drawFilterExtras();
    clearTimeout(tSearch);
    tSearch = setTimeout(go, 250);
  });
  q('[data-ffrom]').addEventListener('change', (e) => { S.f.from = e.target.value; drawFilterExtras(); go(); });
  q('[data-fto]').addEventListener('change', (e) => { S.f.to = e.target.value; drawFilterExtras(); go(); });
  q('[data-fstatus]').addEventListener('change', (e) => { S.f.status = e.target.value; drawFilterExtras(); go(); });
  q('[data-fpay]').addEventListener('change', (e) => { S.f.payment = e.target.value; drawFilterExtras(); go(); });
  drawSupDropdown();
  drawFilterExtras();
  drawInvoiceTable();
}

function drawSupDropdown() {
  const box = S.el.querySelector('[data-supdd]');
  if (!box) return;
  const term = S.f.supText;
  if (!S.f.supOpen || !term) { box.innerHTML = ''; return; }
  const list = supFiltered(term);
  box.innerHTML = `<div class="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
    ${list.slice(0, 10).map((s) => `<button type="button" data-fsuppick="${s.id}" class="w-full px-3 py-2 text-right hover:bg-gray-50 text-sm border-b last:border-b-0"><div class="font-medium">${esc(s.name)}</div><div class="text-xs text-gray-500">${esc(s.supplier_code)}</div></button>`).join('')}
    ${list.length === 0 ? '<div class="px-3 py-2 text-sm text-gray-500 text-center">لا توجد نتائج</div>' : ''}</div>`;
  box.querySelectorAll('[data-fsuppick]').forEach((b) => b.addEventListener('click', () => {
    const s = store.suppliers.find((x) => x.id === Number(b.dataset.fsuppick));
    if (!s) return;
    S.f.supplier = s.id;
    S.f.supText = `${s.name} (${s.supplier_code})`;
    S.f.supOpen = false;
    S.el.querySelector('[data-fsup]').value = S.f.supText;
    drawSupDropdown();
    drawFilterExtras();
    S.page = 1;
    fetchData();
  }));
}

// زر X للتاجر + «مسح الفلاتر» + المطلوب ($ / د.ع)
function drawFilterExtras() {
  const bar = S.el.querySelector('[data-fbar]');
  if (!bar) return;
  const x = bar.querySelector('[data-supx]');
  x.innerHTML = S.f.supplier ? `<button type="button" data-fsupclr class="absolute left-2 top-7 text-gray-400 hover:text-red-500">${ic('x')}</button>` : '';
  x.querySelector('[data-fsupclr]')?.addEventListener('click', () => {
    S.f.supplier = ''; S.f.supText = ''; S.f.supOpen = false;
    S.el.querySelector('[data-fsup]').value = '';
    drawSupDropdown(); drawFilterExtras();
    S.page = 1; fetchData();
  });
  bar.querySelector('[data-fclear]')?.remove();
  const f = S.f;
  if (f.supplier || f.status || f.payment || f.search || f.from || f.to) {
    bar.querySelector('[data-due]').insertAdjacentHTML('beforebegin', `<button type="button" data-fclear class="text-sm text-red-600 hover:text-red-700 flex items-center gap-1 pb-1">${ic('x')}مسح الفلاتر</button>`);
    bar.querySelector('[data-fclear]').addEventListener('click', () => {
      Object.assign(S.f, {
        supplier: '', supText: '', supOpen: false, status: '', payment: '', search: '', from: '', to: '',
      });
      S.page = 1;
      drawInvoicesShell(S.el.querySelector('[data-body]'));
      fetchData();
    });
  }
  const scoped = [...store.balances.values()].filter((b) => !f.supplier || Number(b.supplier_id) === Number(f.supplier));
  const usd = scoped.reduce((s, b) => s + (Number(b.balance_usd) || 0), 0);
  const iqd = scoped.reduce((s, b) => s + (Number(b.balance_iqd) || 0), 0);
  bar.querySelector('[data-due]').innerHTML = `
    <div class="bg-blue-50 text-blue-800 border border-blue-200 px-3 py-1.5 rounded-lg text-sm font-bold shadow-sm flex items-center gap-2"><span>المطلوب ($):</span>${ltr(money(Math.round(usd * 100) / 100, 'USD'))}</div>
    <div class="bg-purple-50 text-purple-800 border border-purple-200 px-3 py-1.5 rounded-lg text-sm font-bold shadow-sm flex items-center gap-2"><span>المطلوب (د.ع):</span>${ltr(money(Math.round(iqd), 'IQD'))}</div>`;
}

// حالة الدفع الفعلية: ذمة المورد صفر أو أقل ⇒ كل فواتيره «مدفوع»، وإلا تُوزَّع مدفوعاته من الأقدم للأحدث
function effectiveStatuses(invoices) {
  const rate = store.rate || 1500;
  const paidSuppliers = new Set();
  const partial = new Set();
  const paid = new Set();
  const bySup = {};
  // المسودة ليست ذمة على المورد فلا تدخل التوزيع (وإلا تظهر المؤكدة «جزئي» بلا أي دفعة)
  invoices.filter((inv) => inv.status === 'CONFIRMED').forEach((inv) => { (bySup[inv.supplier_id] = bySup[inv.supplier_id] || []).push(inv); });
  store.balances.forEach((b) => {
    const totalDebt = (Number(b.balance_iqd) || 0) + (Number(b.balance_usd) || 0) * rate;
    if (totalDebt <= 0) { paidSuppliers.add(Number(b.supplier_id)); return; }
    const invs = bySup[b.supplier_id];
    if (!invs) return;
    const totalAmt = invs.reduce((s, inv) => s + (Number(inv.total_iqd) || 0) + (Number(inv.total_usd) || 0) * rate, 0);
    let paidSoFar = totalAmt - totalDebt;
    if (paidSoFar <= 0) return;
    [...invs].sort((a, c) => String(a.created_at).localeCompare(String(c.created_at))).forEach((inv) => {
      const t = (Number(inv.total_iqd) || 0) + (Number(inv.total_usd) || 0) * rate;
      if (paidSoFar >= t) { paid.add(inv.id); paidSoFar -= t; } else if (paidSoFar > 0) { partial.add(inv.id); paidSoFar = 0; }
    });
  });
  return (inv) => (paidSuppliers.has(Number(inv.supplier_id)) || paid.has(inv.id) ? 'PAID' : partial.has(inv.id) ? 'PARTIAL' : inv.payment_status);
}

function drawInvoiceTable() {
  const box = S.el.querySelector('[data-itable]');
  if (!box) return;
  const list = S.invoices;
  if (!list.length) { box.innerHTML = empty('لا توجد فواتير'); return; }
  const rate = store.rate || 1500;
  const eff = effectiveStatuses(list);
  const whs = store.warehouses || [];
  const rows = list.map((inv) => {
    const ti = Number(inv.total_iqd) || 0;
    const tu = Number(inv.total_usd) || 0;
    const pi = Number(inv.paid_iqd) || 0;
    const pu = Number(inv.paid_usd) || 0;
    const st = eff(inv);
    const pvI = Number(inv.supplier_previous_iqd) || 0;
    const pvU = Number(inv.supplier_previous_usd) || 0;
    const wid = inv.target_warehouse_id ? Number(inv.target_warehouse_id) : '';
    return `<tr class="hover:bg-gray-50">
      <td class="px-3 py-3 text-sm font-medium">${ltr(`#${inv.invoice_number}`)}</td>
      <td class="px-3 py-3 text-sm text-gray-700 whitespace-nowrap">${inv.receipt_code ? `<span class="font-medium" style="direction:ltr;display:inline-block">${esc(inv.receipt_code)}</span>` : '<span class="text-gray-300">-</span>'}</td>
      <td class="px-3 py-3 text-sm text-gray-600">${ltr(dateEN(inv.created_at))}</td>
      <td class="px-3 py-3 text-sm text-gray-900"><button type="button" data-supdet="${inv.supplier_id}" class="text-blue-600 hover:text-blue-800 hover:underline cursor-pointer text-right" title="عرض تفاصيل المورد">${esc(inv.supplier_name)}</button></td>
      <td class="px-2 py-3 whitespace-nowrap bg-teal-50/40"><select data-target="${inv.id}" class="text-xs border border-teal-200 rounded px-1.5 py-1 bg-white text-teal-800 font-medium cursor-pointer hover:border-teal-400 focus:outline-none focus:ring-1 focus:ring-teal-400" title="المخزن المعنونة له الفاتورة (وجهة الاستلام)">
        ${!whs.length ? `<option value="${wid}">${esc(inv.target_warehouse_name || '—')}</option>` : `${wid ? '' : '<option value="" selected>—</option>'}${whs.map((w) => `<option value="${w.id}" ${Number(w.id) === wid ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}`}</select></td>
      <td class="px-1.5 py-3 text-xs font-medium text-amber-700 bg-amber-50 whitespace-nowrap">${ltr(pvI ? money(pvI, 'IQD') : '-')}</td>
      <td class="px-1.5 py-3 text-xs font-medium text-amber-700 bg-amber-50 whitespace-nowrap">${ltr(pvU ? money(pvU, 'USD') : '-')}</td>
      <td class="px-3 py-3 text-sm font-medium text-gray-900">${ltr(ti ? money(ti, 'IQD') : '-')}</td>
      <td class="px-3 py-3 text-sm font-medium text-green-700">${ltr(tu ? money(tu, 'USD') : '-')}</td>
      <td class="px-3 py-3 text-sm font-bold text-purple-700 bg-purple-50">${ltr(money(Math.round(ti + tu * rate), 'IQD'))}</td>
      <td class="px-3 py-3 text-sm font-medium text-blue-600">${ltr(pi ? money(pi, 'IQD') : '-')}</td>
      <td class="px-3 py-3 text-sm font-medium text-blue-600">${ltr(pu ? money(pu, 'USD') : '-')}</td>
      <td class="px-3 py-3">${badge(inv.status === 'CONFIRMED' ? 'مؤكدة' : 'مسودة', inv.status === 'CONFIRMED' ? 'success' : 'warning')}</td>
      <td class="px-3 py-3">${badge(st === 'PAID' ? 'مدفوع' : st === 'PARTIAL' ? 'جزئي' : 'غير مدفوع', st === 'PAID' ? 'success' : st === 'PARTIAL' ? 'warning' : 'danger')}</td>
      <td class="px-3 py-3"><div class="flex items-center gap-1">
        <button type="button" data-view="${inv.id}" class="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="عرض التفاصيل">${ic('eye')}</button>
        <button type="button" data-rcpt="${inv.id}" class="p-2 rounded-lg transition-colors ${inv.printed_at ? 'text-red-600 hover:bg-red-50' : 'text-orange-600 hover:bg-orange-50'}" title="${inv.printed_at ? 'قائمة الاستلام — مطبوعة' : 'قائمة الاستلام'}">${ic('package')}</button>
        ${!inv.no_debt && (pi !== 0 || pu !== 0) ? `<button type="button" data-pays="${inv.id}" class="p-2 text-purple-600 hover:bg-purple-50 rounded-lg transition-colors" title="عرض الدفعات">${ic('dollar-sign')}</button>` : ''}
        ${st !== 'PAID' ? `<button type="button" data-qpay="${inv.id}" class="p-2 text-green-600 hover:bg-green-50 rounded-lg transition-colors" title="دفع سريع">${ic('wallet')}</button>` : ''}
      </div></td></tr>`;
  }).join('');
  const t = S.totals;
  const pages = Math.ceil(S.total / PER_PAGE);
  const totalsRow = `<tr class="bg-blue-50 font-bold border-t-2 border-blue-200">
    <td class="px-3 py-3 text-sm" colspan="7">الإجمالي (${S.total} فاتورة) - سعر الصرف: ${Number(rate).toLocaleString('en-US')}
      ${S.total > PER_PAGE ? `<div class="flex items-center gap-2 mt-1">
        <button type="button" data-pg="${S.page - 1}" ${S.page === 1 ? 'disabled' : ''} class="px-2 py-0.5 text-xs bg-white border rounded hover:bg-gray-100 disabled:opacity-40">◀ السابق</button>
        <span class="text-xs font-normal">${S.page} / ${pages}</span>
        <button type="button" data-pg="${S.page + 1}" ${S.page >= pages ? 'disabled' : ''} class="px-2 py-0.5 text-xs bg-white border rounded hover:bg-gray-100 disabled:opacity-40">التالي ▶</button></div>` : ''}</td>
    <td class="px-3 py-3 text-sm text-gray-900">${ltr(money(t.sum_total_iqd, 'IQD'))}</td>
    <td class="px-3 py-3 text-sm text-green-700">${ltr(money(t.sum_total_usd, 'USD'))}</td>
    <td class="px-3 py-3 text-sm font-bold text-purple-700 bg-purple-100">${ltr(money(Math.round(t.sum_total_iqd + t.sum_total_usd * rate), 'IQD'))}</td>
    <td class="px-3 py-3 text-sm text-blue-600">${ltr(money(t.sum_paid_iqd, 'IQD'))}</td>
    <td class="px-3 py-3 text-sm text-blue-600">${ltr(money(t.sum_paid_usd, 'USD'))}</td>
    <td class="px-3 py-3" colspan="3"></td></tr>`;
  box.innerHTML = `<div class="overflow-x-auto"><table class="w-full min-w-[1000px] border-collapse [&_th]:border [&_th]:border-gray-200 [&_td]:border [&_td]:border-gray-200">
    <thead class="bg-gray-50 border-b border-gray-200"><tr>
      <th class="${TH}">رقم الفاتورة</th><th class="${TH}">كود الاستلام</th><th class="${TH}">التاريخ</th><th class="${TH}">المورد</th>
      <th class="px-2 py-3 text-right text-xs font-medium text-teal-700 bg-teal-50 whitespace-nowrap w-[1%]">المخزن</th>
      <th class="px-1.5 py-3 text-right text-xs font-medium text-amber-700 bg-amber-50 whitespace-nowrap w-[1%]">رصيد سابق (د.ع)</th>
      <th class="px-1.5 py-3 text-right text-xs font-medium text-amber-700 bg-amber-50 whitespace-nowrap w-[1%]">رصيد سابق ($)</th>
      <th class="${TH}">المبلغ (د.ع)</th><th class="${TH}">المبلغ ($)</th><th class="px-3 py-3 text-right text-sm font-medium text-purple-700 bg-purple-50">الإجمالي (د.ع)</th>
      <th class="${TH}">المدفوع (د.ع)</th><th class="${TH}">المدفوع ($)</th><th class="${TH}">الحالة</th><th class="${TH}">الدفع</th><th class="${TH}">إجراءات</th>
    </tr></thead><tbody>${rows}${totalsRow}</tbody></table></div>`;
  const byId = (id) => S.invoices.find((x) => x.id === Number(id));
  box.querySelectorAll('[data-supdet]').forEach((b) => b.addEventListener('click', () => {
    const s = store.suppliers.find((x) => x.id === Number(b.dataset.supdet));
    if (s) openSupplierDetails(s);
  }));
  box.querySelectorAll('[data-target]').forEach((sel) => {
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', () => changeTarget(byId(sel.dataset.target), Number(sel.value)));
  });
  box.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => viewInvoice(byId(b.dataset.view))));
  box.querySelectorAll('[data-rcpt]').forEach((b) => b.addEventListener('click', () => openReceipt(byId(b.dataset.rcpt))));
  box.querySelectorAll('[data-pays]').forEach((b) => b.addEventListener('click', () => paymentsModal(byId(b.dataset.pays), { onChanged: () => fetchData() })));
  box.querySelectorAll('[data-qpay]').forEach((b) => b.addEventListener('click', () => openQuickPayment(byId(b.dataset.qpay))));
  box.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => {
    S.page = Math.min(Math.max(1, Number(b.dataset.pg)), Math.max(1, pages));
    fetchData();
  }));
}

// المخزن المستهدف — تحديث محلي متفائل مع تراجع عند الفشل
async function changeTarget(inv, wid) {
  if (!inv || !wid || wid === Number(inv.target_warehouse_id)) return;
  const prev = { id: inv.target_warehouse_id, name: inv.target_warehouse_name };
  const wh = store.warehouses.find((w) => Number(w.id) === wid);
  inv.target_warehouse_id = wid;
  inv.target_warehouse_name = wh ? wh.name : null;
  try {
    await api.put(`/api/purchases/${inv.id}/target`, { warehouse_id: wid }, { quiet: true });
    toast(`المخزن المستهدف: ${wh ? wh.name : ''}`, 'ok');
  } catch (e) {
    inv.target_warehouse_id = prev.id;
    inv.target_warehouse_name = prev.name;
    toast((e && e.message) || 'فشل تغيير المخزن', 'err');
    drawInvoiceTable();
  }
}

// ===== النوافذ =====
async function viewInvoice(inv) {
  if (!inv) return;
  try {
    await Promise.all([loadWarehouses(), loadBoxes()]);
    await invoiceDetailsModal(inv.id, {
      isAdmin: S.isAdmin,
      onUpdated: () => fetchData(),
      onQuickPayment: (full) => openQuickPayment(full),
      onEdit: (full, refresh) => {
        if (S.ctx.tabs.on()) { closeModals(); S.ctx.tabs.purchase({ invoiceId: full.id }); return; }
        invoiceFormModal({ isAdmin: S.isAdmin, editInvoice: full, onSaved: () => refresh() });
      },
      onDuplicate: (supplierId, rows) => {
        openNewInvoice(supplierId, rows);
        toast('تم نسخ الفاتورة — عدّل ثم احفظ', 'ok');
      },
    });
  } catch (_) {
    toast('خطأ في جلب تفاصيل الفاتورة', 'err');
  }
}

async function openReceipt(inv) {
  if (!inv) return;
  let full = inv;
  try { full = (await api.get(`/api/purchases/${inv.id}`, { quiet: true })).invoice; } catch (_) { /* نعرض ما عندنا */ }
  receiptModal(full, (id) => {
    const row = S && S.invoices.find((x) => x.id === id);
    if (row && !row.printed_at) { row.printed_at = new Date().toISOString(); drawInvoiceTable(); }
  });
}

function openQuickPayment(inv) {
  if (!inv) return;
  quickPayModal(inv, { isAdmin: S.isAdmin, onChanged: () => fetchData() }).catch(() => toast('خطأ في فتح نافذة التسديد', 'err'));
}

function openSupplierDetails(supplier) {
  supplierDetailsModal(supplier, {
    onViewInvoice: (inv) => viewInvoice(inv),
    onQuickPayment: (inv) => openQuickPayment(inv),
  });
}

// فاتورة جديدة (فارغة أو معبّأة من النسخ/نواقص المورد) — بعد الحفظ تُمسح الفلاتر حتى تظهر الفاتورة
function afterNewInvoice() {
  if (!S || S.dead) return;
  const d = defaultDates();
  Object.assign(S.f, {
    supplier: '', supText: '', supOpen: false, status: '', payment: '', from: d.from, to: d.to,
  });
  S.page = 1;
  if (S.tab === 'invoices' && S.el.querySelector('[data-itable]')) drawInvoicesShell(S.el.querySelector('[data-body]'));
  fetchData();
}
// طُبع كشف الاستلام من سؤال «تريد طباعتها؟» ⇒ زر قائمة الاستلام يصير أحمر
function afterPrinted(id) {
  if (!S || S.dead) return;
  const row = S.invoices.find((x) => x.id === Number(id));
  if (row) { row.printed_at = row.printed_at || new Date().toISOString(); if (S.tab === 'invoices') drawInvoiceTable(); }
  fetchData();
}
// الفاتورة الأساسية: موجودة في كل برنامج، تُفتح للإضافة مباشرة
const baseSupplier = () => store.suppliers.find((s) => s.is_base && s.base_invoice_id);
async function openBaseInvoice() {
  const b = baseSupplier();
  if (!b) return;
  if (S.ctx.tabs.on()) { closeModals(); S.ctx.tabs.purchase({ invoiceId: b.base_invoice_id }); return; }
  try {
    const { invoice } = await api.get(`/api/purchases/${b.base_invoice_id}`);
    await invoiceFormModal({ isAdmin: S.isAdmin, editInvoice: invoice, onSaved: () => fetchData() });
  } catch (_) { /* أُبلغ بالخطأ */ }
}
async function openNewInvoice(supplierId = '', rows = null) {
  if (S.ctx.tabs.on()) { closeModals(); S.ctx.tabs.purchase({ supplierId, rows }); return; }
  try {
    await invoiceFormModal({
      isAdmin: S.isAdmin, initialSupplierId: supplierId, initialItems: rows, onSaved: afterNewInvoice, onPrinted: afterPrinted,
    });
  } catch (_) { /* أُبلغ بالخطأ */ }
}

// ===== نواقص مورد: منتقي المورد بنواقصه =====
// المفعّل: أي نقص (سالب الرئيسي أو سالب الثانوي غير المغطّى) — المتوقّف: نقص الثانوي حصراً
function isNegCandidate(p) {
  const s = computeShortage(p);
  if (!p.is_active) return s.secNeg;
  return s.mainNeg || s.secNeg;
}

async function openNegSupplierPicker() {
  try {
    await Promise.all([loadProducts(true), loadWarehouses(), loadSuppliers()]);
  } catch (_) { return; }
  const source = store.products || [];
  const counts = new Map();
  source.forEach((p) => {
    if (p.supplier_id && isNegCandidate(p) && computeShortage(p).deficit > 0) counts.set(Number(p.supplier_id), (counts.get(Number(p.supplier_id)) || 0) + 1);
  });
  const st = { term: '' };
  const m = twModal({
    title: 'نواقص مورد — اختر المورد',
    size: 'md',
    body: `<div class="space-y-3">
      <p class="text-xs text-gray-500">اختر مورداً لفتح فاتورة شراء معبّأة تلقائياً بمنتجاته المفعّلة الناقصة — سالب الرئيسي، وسالب الثانوي غير المغطّى برصيد الرئيسي (بعد طرح المشترى بالطريق). ومعها المنتجات المتوقّفة التي نقصها بمخزن ثانوي غير مغطّى.</p>
      <input type="text" data-nsearch placeholder="ابحث عن المورد بالاسم أو الكود..." class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" autocomplete="off">
      <div class="border border-gray-200 rounded-lg max-h-72 overflow-y-auto" data-nlist></div></div>`,
  });
  const listEl = m.body.querySelector('[data-nlist]');
  const draw = () => {
    const term = st.term.trim().toLowerCase();
    const list = store.suppliers.filter((s) => (counts.get(Number(s.id)) || 0) > 0)
      .filter((s) => !term || s.name.toLowerCase().includes(term) || String(s.supplier_code || '').toLowerCase().includes(term))
      .sort((a, b) => (counts.get(Number(b.id)) || 0) - (counts.get(Number(a.id)) || 0));
    listEl.innerHTML = !list.length ? `<div class="text-center text-sm text-gray-500 py-6">${counts.size === 0 ? 'لا يوجد موردون لديهم نواقص' : 'لا توجد نتائج'}</div>`
      : list.map((s) => `<button type="button" data-npick="${s.id}" class="w-full flex items-center justify-between gap-2 px-3 py-2 text-right hover:bg-gray-50 border-b last:border-b-0">
        <div><div class="font-medium text-sm">${esc(s.name)}</div><div class="text-xs text-gray-500">${esc(s.supplier_code)}</div></div>
        <span class="shrink-0 flex items-center gap-1"><span class="text-xs font-bold text-red-600 bg-red-50 rounded-full px-2 py-0.5">${counts.get(Number(s.id))} ناقص</span></span></button>`).join('');
    listEl.querySelectorAll('[data-npick]').forEach((b) => b.addEventListener('click', () => {
      const s = store.suppliers.find((x) => x.id === Number(b.dataset.npick));
      if (s && pickNegSupplier(s, source)) m.close();
    }));
  };
  m.body.querySelector('[data-nsearch]').addEventListener('input', (e) => { st.term = e.target.value; draw(); });
  draw();
}

// يعبّئ الفاتورة بمنتجات المورد ذات النقص الصافي؛ المغطّاة بالكامل بشراء بالطريق تُستبعد حتى لا تُشترى مرتين
function pickNegSupplier(supplier, source) {
  const negs = source.filter((p) => Number(p.supplier_id) === Number(supplier.id) && isNegCandidate(p));
  const stillShort = negs.filter((p) => computeShortage(p).deficit > 0);
  const covered = negs.length - stillShort.length;
  if (!stillShort.length) {
    toast(covered > 0 ? `كل نواقص هذا المورد (${covered}) مغطّاة بشراء بالطريق` : 'لا توجد نواقص لهذا المورد', 'err');
    return false;
  }
  const rows = stillShort.map((p) => {
    const pack = Math.max(1, Number(p.pack_size) || 1);
    const unit = Number(p.unit_cost) || 0;
    const sh = computeShortage(p);
    return {
      product_id: p.id,
      product_name: p.name,
      product_sku: p.sku || '',
      supplier_code: supplier.supplier_code || '',
      qty: Math.max(1, Math.ceil(sh.deficit)),
      pack_size: pack,
      unit_cost: unit,
      carton_cost: unit * pack,
      currency: p.unit_cost_currency === 'USD' ? 'USD' : 'IQD',
      is_piece_purchase: false,
      pieces_qty: 0,
      _neg_balance: -sh.deficit,
      _pending_qty: sh.pending,
      _neg_main: sh.mainNeg,
      _neg_sec: sh.secNeg,
      _inactive: !p.is_active,
    };
  });
  openNewInvoice(supplier.id, rows);
  if (covered > 0) toast(`تم استبعاد ${covered} منتج مغطّى بشراء بالطريق`, 'ok');
  return true;
}

// ===== تبويب الموردين =====
function drawSuppliers(body) {
  body.innerHTML = `<div class="space-y-4">
    <div class="flex items-center justify-between gap-3">
      <p class="text-sm text-gray-500 whitespace-nowrap">${store.suppliers.length} مورد</p>
      <input type="text" data-ssearch value="${esc(S.supSearch)}" placeholder="بحث عن مورد..." class="flex-1 max-w-xs px-3 py-1.5 border border-gray-300 rounded-lg text-sm text-right">
      <button type="button" data-ssort class="flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-lg border border-gray-300 hover:bg-gray-50 transition-colors whitespace-nowrap"></button>
    </div><div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-sgrid></div></div>`;
  body.querySelector('[data-ssearch]').addEventListener('input', (e) => { S.supSearch = e.target.value; drawSupplierGrid(); });
  body.querySelector('[data-ssort]').addEventListener('click', () => { S.supSort = S.supSort === 'desc' ? 'asc' : 'desc'; drawSupplierGrid(); });
  drawSupplierGrid();
}

function drawSupplierGrid() {
  const body = S.el.querySelector('[data-body]');
  const sortBtn = body.querySelector('[data-ssort]');
  sortBtn.innerHTML = S.supSort === 'desc' ? `${ic('arrow-down', 'w-4 h-4 text-red-500')} الأعلى ذمة أولاً` : `${ic('arrow-up', 'w-4 h-4 text-green-500')} الأقل ذمة أولاً`;
  const term = S.supSearch.trim().toLowerCase();
  const list = store.suppliers
    .filter((s) => !term || s.name.toLowerCase().includes(term) || String(s.supplier_code || '').toLowerCase().includes(term))
    .map((s) => ({ s, b: store.balances.get(Number(s.id)) || null }))
    .sort((a, c) => {
      const ad = (Number(a.b && a.b.balance_iqd) || 0) + (Number(a.b && a.b.balance_usd) || 0) * 1500;
      const cd = (Number(c.b && c.b.balance_iqd) || 0) + (Number(c.b && c.b.balance_usd) || 0) * 1500;
      return S.supSort === 'desc' ? cd - ad : ad - cd;
    });
  const tone = (v) => (v > 0 ? ['bg-red-50 border border-red-200', 'text-red-600'] : v < 0 ? ['bg-yellow-50 border border-yellow-200', 'text-yellow-600'] : ['bg-green-50 border border-green-200', 'text-green-600']);
  const grid = body.querySelector('[data-sgrid]');
  grid.innerHTML = list.map(({ s, b }) => {
    const bi = Number(b && b.balance_iqd) || 0;
    const bu = Number(b && b.balance_usd) || 0;
    const [ci, ti] = tone(bi);
    const [cu, tu] = tone(bu);
    return card(`<div class="cursor-pointer group hover:bg-blue-50/50 -m-4 p-4 rounded-xl transition-colors" data-scard="${s.id}">
      <div class="flex items-start justify-between mb-3"><div><h3 class="font-semibold text-gray-900">${esc(s.name)}</h3><p class="text-sm text-gray-500 font-mono">${esc(s.supplier_code)}</p></div>
        <div class="flex items-center gap-1">
          ${s.is_base ? '' : `<button type="button" data-spay="${s.id}" class="p-2 text-green-600 hover:text-green-700 hover:bg-green-50 rounded-lg" title="تسديد">${ic('dollar-sign')}</button>`}
          <button type="button" data-sedit="${s.id}" class="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg">${ic('edit-2')}</button></div></div>
      ${s.phone ? `<p class="text-sm text-gray-500 mb-3" dir="ltr">${esc(s.phone)}</p>` : ''}
      ${s.default_box_id ? `<p class="text-xs text-blue-500 mb-3">💳 ${esc(s.box_name || 'صندوق محدد')}</p>` : ''}
      ${Number(s.auto_discount_pct) > 0 ? `<p class="text-xs text-amber-700 mb-3">🏷️ خصم تلقائي ${Number(s.auto_discount_pct)}% على فواتير الشراء</p>` : ''}
      <div class="pt-3 border-t border-gray-100"><div class="grid grid-cols-2 gap-2">
        <div class="text-center p-2 rounded-lg ${ci}"><p class="text-[10px] text-gray-500 mb-0.5">ذمة الدينار</p><p class="font-bold text-sm ${ti}">${money(bi, 'IQD')}</p></div>
        <div class="text-center p-2 rounded-lg ${cu}"><p class="text-[10px] text-gray-500 mb-0.5">ذمة الدولار</p><p class="font-bold text-sm ${tu}">${money(bu, 'USD')}</p></div></div></div>
      <div class="mt-3 pt-2 border-t border-gray-100"><span class="flex items-center justify-center gap-2 text-sm text-blue-600 font-medium group-hover:text-blue-700">${ic('eye')}عرض الفواتير والتسديدات</span></div></div>`);
  }).join('');
  const sup = (id) => store.suppliers.find((x) => x.id === Number(id));
  grid.querySelectorAll('[data-scard]').forEach((c) => c.addEventListener('click', () => { const s = sup(c.dataset.scard); if (s) openSupplierDetails(s); }));
  grid.querySelectorAll('[data-spay]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    quickPayForSupplier(Number(b.dataset.spay), { isAdmin: S.isAdmin, onChanged: () => fetchData() }).catch((err) => toast((err && err.message) || 'خطأ في فتح نافذة التسديد', 'err'));
  }));
  grid.querySelectorAll('[data-sedit]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    await loadBoxes().catch(() => {});
    supplierModal(sup(b.dataset.sedit), () => fetchData());
  }));
}

// ===== تبويب المدفوعات =====
const dateTime = (s) => `<div style="direction:ltr;display:inline-block"><div class="font-medium">${dateEN(s)}</div><div class="text-xs text-gray-400">${timeEN(s, true)}</div></div>`;

function drawPayments(body) {
  if (!S.payments) { body.innerHTML = card(spinLg, 'none'); return; }
  if (!S.payments.length) { body.innerHTML = card(empty('لا توجد مدفوعات'), 'none'); return; }
  body.innerHTML = card(`<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      <th class="${TH4}">رقم الدفعة</th><th class="${TH4}">التاريخ والوقت</th><th class="${TH4}">المورد</th><th class="${TH4}">المبلغ</th><th class="${TH4}">الحساب</th><th class="${TH4}">الموظف</th></tr></thead>
    <tbody class="divide-y divide-gray-100">${S.payments.map((p) => `<tr class="hover:bg-gray-50">
      <td class="px-4 py-3 text-sm font-medium">${ltr(`#${p.id}`)}</td>
      <td class="px-4 py-3 text-sm text-gray-600">${dateTime(p.at)}</td>
      <td class="px-4 py-3 text-sm text-gray-900">${esc(p.supplier_name)}</td>
      <td class="px-4 py-3 text-sm font-medium text-gray-900">${money(p.amount, p.currency)}</td>
      <td class="px-4 py-3 text-sm text-gray-600">${esc(p.box_name || '')}</td>
      <td class="px-4 py-3 text-sm text-gray-500">${esc(p.created_by_name || '-')}</td></tr>`).join('')}</tbody></table></div>`, 'none');
}

// ===== سجل السماح (اعتماد المدير) =====
function drawDiscounts(body) {
  if (!S.discounts) { body.innerHTML = card(spinLg, 'none'); return; }
  if (!S.discounts.length) { body.innerHTML = card(empty('لا توجد سماحات مسجلة'), 'none'); return; }
  const cur = (d) => d.debt_currency || d.currency;
  body.innerHTML = card(`<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      <th class="px-4 py-3 text-center text-sm font-medium text-gray-700">معتمد</th><th class="${TH4}">رقم العملية</th><th class="${TH4}">التاريخ والوقت</th><th class="${TH4}">المورد</th>
      <th class="${TH4}">مبلغ السماح</th><th class="${TH4}">الفواتير</th><th class="${TH4}">الملاحظة</th><th class="${TH4}">الموظف</th></tr></thead>
    <tbody class="divide-y divide-gray-100">${S.discounts.map((d) => `<tr class="hover:bg-gray-50 ${!d.approved ? 'bg-yellow-50' : ''}">
      <td class="px-4 py-3 text-center"><button type="button" data-appr="${d.id}" class="w-7 h-7 rounded-md border-2 flex items-center justify-center transition-all ${d.approved ? 'bg-green-500 border-green-500 text-white' : 'bg-white border-gray-300 text-transparent hover:border-green-400'}" title="${d.approved ? 'معتمد - اضغط لإلغاء' : 'غير معتمد - اضغط للاعتماد'}">✓</button></td>
      <td class="px-4 py-3 text-sm font-medium">${ltr(`#${d.id}`)}</td>
      <td class="px-4 py-3 text-sm text-gray-600">${dateTime(d.at)}</td>
      <td class="px-4 py-3 text-sm"><div class="font-medium text-gray-900">${esc(d.supplier_name)}</div><div class="text-xs text-gray-500 font-mono">${esc(d.supplier_code)}</div></td>
      <td class="px-4 py-3 text-sm font-bold text-purple-600"><span dir="ltr">${cur(d) === 'USD' ? `$${Number(d.debt_amount ?? d.amount).toLocaleString('en-US')}` : `${Number(d.debt_amount ?? d.amount).toLocaleString('en-US')} د.ع`}</span></td>
      <td class="px-4 py-3 text-sm text-gray-600">${d.invoices && d.invoices.length ? `<div class="space-y-1">${d.invoices.map((iv) => `<div class="text-xs"><span class="font-mono">#${iv.invoice_number}</span><span class="text-gray-400 mx-1">→</span><span class="text-green-600">${Number(iv.applied_usd) ? `$${Number(iv.applied_usd).toLocaleString('en-US')}` : Number(iv.applied_iqd || 0).toLocaleString('en-US')}</span></div>`).join('')}</div>` : '-'}</td>
      <td class="px-4 py-3 text-sm text-gray-500 max-w-[200px]"><span class="truncate block" title="${esc(d.notes || '')}">${esc(d.notes || '-')}</span></td>
      <td class="px-4 py-3 text-sm"><div class="font-medium text-gray-900">${esc(d.created_by_name || '-')}</div><div class="text-xs text-gray-400">ID: ${esc(d.user_id ?? '')}</div></td></tr>`).join('')}</tbody></table></div>`, 'none');
  body.querySelectorAll('[data-appr]').forEach((b) => b.addEventListener('click', async () => {
    const d = S.discounts.find((x) => x.id === Number(b.dataset.appr));
    if (!d) return;
    try {
      const r = await api.post(`/api/supplier-payments/${d.id}/approve`, {}, { quiet: true });
      toast(d.approved ? 'تم إلغاء الاعتماد' : 'تم اعتماد السماح ✅', 'ok');
      d.approved = r.approved;
      drawDiscounts(body);
    } catch (_) {
      toast('غير مصرح - المدير فقط يقدر يعتمد', 'err');
    }
  }));
}

// ===== سجلات التغييرات =====
function drawAudit(body) {
  if (!S.audit) { body.innerHTML = card(spinLg, 'none'); return; }
  if (!S.audit.length) { body.innerHTML = card(empty('لا توجد سجلات تغييرات'), 'none'); return; }
  body.innerHTML = card(`<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      <th class="${TH4}">التاريخ والوقت</th><th class="${TH4}">رقم القائمة</th><th class="px-4 py-3 text-center text-sm font-medium text-gray-700">العملية</th>
      <th class="${TH4}">التفاصيل</th><th class="${TH4}">التغييرات</th><th class="${TH4}">الموظف</th></tr></thead>
    <tbody class="divide-y divide-gray-100">${S.audit.map((log) => {
    const [label, color] = ACTIONS[log.action] || [log.action, 'bg-gray-100 text-gray-700'];
    const ch = log.changes && typeof log.changes === 'object' ? Object.entries(log.changes) : [];
    return `<tr class="hover:bg-gray-50">
      <td class="px-4 py-3 text-sm text-gray-600"><div style="direction:ltr;display:inline-block"><div class="font-medium">${dateEN(log.changed_at)}</div><div class="text-xs text-gray-400">${timeEN(log.changed_at)}</div></div></td>
      <td class="px-4 py-3 text-sm font-mono">${log.invoice_number ? `#${esc(log.invoice_number)}` : '<span class="text-gray-400">محذوفة</span>'}</td>
      <td class="px-4 py-3 text-center"><span class="px-2 py-1 rounded-full text-xs font-medium ${color}">${esc(label)}</span></td>
      <td class="px-4 py-3 text-sm text-gray-600 max-w-[300px]"><span class="truncate block" title="${esc(log.note || '')}">${esc(log.note || '-')}</span></td>
      <td class="px-4 py-3 text-sm text-gray-500 max-w-[250px]">${ch.length ? `<div class="space-y-1">${ch.map(([k, v]) => `<div class="text-xs"><span class="font-medium text-gray-600">${esc(k)}:</span> <span class="text-red-500 line-through">${esc(String((v && v.old) || '-'))}</span> → <span class="text-green-600">${esc(String((v && v.new) || '-'))}</span></div>`).join('')}</div>` : '-'}</td>
      <td class="px-4 py-3 text-sm font-medium text-gray-900">${esc(log.changed_by_name || '-')}</td></tr>`;
  }).join('')}</tbody></table></div>`, 'none');
}
