// © 2026 Lava Tools — MIT License (see LICENSE)
// المخزون بنفس شكل وعمل البرنامج الحالي: الأرصدة (كارتون + قطع مفتوحة) وتدفق المخزون ودفعات FIFO، صفحة الاستلام المستقلة
// (جزئي/كامل + النقل)، السجل (الحركات، حركات القطع، سجل الاستلام، تتبع FIFO)، التسويات الموافق عليها، والمخازن (أدمن)
import { api, qs } from '../api.js';
import { toast, debounce } from '../ui.js';
import { btn, busy } from '../tw.js';
import { warehouses as warehousesCached } from '../common.js';
import {
  ic, tabs, selectField, searchInput, spinner,
} from '../inventory/kit.js';
import { renderBalances, statsHtml } from '../inventory/balances.js';
import { renderReceipts, receiveDialog as receiveFlow } from '../inventory/receipts.js';
import { renderLog, loadSub } from '../inventory/log.js';
import { renderSettlements } from '../inventory/settlements.js';
import { renderWarehouses } from '../inventory/warehouses.js';
import { openAdjustment, openTransfer, openCartonOp } from '../inventory/modals.js';

let S = null;
const OLD_TABS = {
  bal: 'balances', recv: 'receipts', log: 'log', wh: 'warehouses',
};

// نافذة الاستلام لفاتورة برقمها (تحذير النقل أولاً إن لم يُسجَّل) — للصفحات الأخرى
export function receiveDialog(invoiceId, after) {
  return receiveFlow(invoiceId, after);
}

// fixedTab: صفحة «استلام البضائع» المستقلة بالقائمة = نفس شاشة الاستلام بلا بقية التبويبات
export async function render(el, ctx, fixedTab) {
  const isAdmin = ctx.can('admin');
  const want = (ctx.query && ctx.query.tab) || sessionStorage.getItem('inv_tab') || 'balances';
  let tab = OLD_TABS[want] || want;
  if (fixedTab) tab = fixedTab;
  else if (!['balances', 'log', 'settlements', 'warehouses'].includes(tab) || (!isAdmin && ['settlements', 'warehouses'].includes(tab))) tab = 'balances';
  S = {
    el,
    ctx,
    tab,
    fixed: !!fixedTab,
    logSub: 'movements',
    search: '',
    receiptSearch: '',
    warehouseFilter: '',
    sortBy: 'balance',
    sortDir: 'desc',
    lastMovementFilter: '',
    excludeNegative: false,
    movementDateFilter: 'today',
    movementPage: 0,
    pieceMovePage: 0,
    logPage: 0,
    balances: [],
    warehouses: [],
    products: null,
    pending: null,
    loading: true,
    expandedFlow: null,
    expandedInvoice: null,
    expandedLog: null,
  };
  S.onLogSub = () => { S.movesData = null; drawHead(); drawContent(); };
  S.reloadBalances = () => fetchBalances().then(() => { if (S.tab === 'balances') { drawStats(); drawContent(); } });
  S.reloadWarehouses = async () => { S.warehouses = await warehousesCached(true); };
  S.refreshAfterWrite = () => {
    S.pending = S.tab === 'receipts' ? S.pending : null;
    S.ctx.refreshCounters();
    return Promise.allSettled([S.tab === 'receipts' ? drawContent() : null, S.reloadBalances()]);
  };
  S.syncSort = () => {
    const sel = $root('[data-sort-sel]');
    if (sel) sel.value = `${S.sortBy}-${S.sortDir}`;
  };
  el.innerHTML = '<div class="space-y-6"><div data-inv-stats></div><div data-inv-head></div><div data-inv-tabs></div><div data-inv-content></div></div>';
  S.root = el.firstElementChild;
  drawHead();
  drawTabs();
  drawContent();
  await fetchBase();
}

async function fetchBalances() {
  try {
    const d = await api.get(`/api/inventory/balance${qs({ warehouse_id: S.warehouseFilter, exclude_zero: 1 })}`, { quiet: true });
    S.balances = d.rows;
  } catch (e) {
    toast(e.message || 'خطأ في جلب البيانات', 'err');
  }
}

async function fetchBase() {
  const [w] = await Promise.allSettled([warehousesCached(true), fetchBalances()]);
  if (w.status === 'fulfilled') S.warehouses = w.value;
  S.loading = false;
  drawHead();
  if (S.tab === 'balances') { drawStats(); drawContent(); }
}

// عنصر من الصفحة الحالية فقط (بعد الانتقال لصفحة أخرى لا نرسم شيئاً)
const $root = (sel) => (S && S.root && S.root.isConnected ? S.root.querySelector(sel) : null);

const products = async () => {
  if (!S.products) S.products = (await api.get('/api/inventory/products')).rows;
  return S.products;
};
const activeWh = () => S.warehouses.filter((w) => w.active !== 0 && w.active !== false);

function drawStats() {
  const box = $root('[data-inv-stats]');
  if (!box) return;
  box.innerHTML = S.tab === 'balances' && !S.loading ? statsHtml(S) : '';
  box.classList.toggle('hidden', !box.innerHTML);
}

function drawTabs() {
  const isAdmin = S.ctx.can('admin');
  const list = [
    { id: 'balances', label: 'الأرصدة' },
    { id: 'log', label: '📋 السجل' },
    ...(isAdmin ? [{ id: 'settlements', label: '✅ التسويات الموافق عليها' }, { id: 'warehouses', label: '🏪 المخازن' }] : []),
  ];
  const box = $root('[data-inv-tabs]');
  if (!box) return;
  if (S.fixed) {
    box.innerHTML = '<h1 class="text-2xl font-bold text-gray-900">استلام البضائع</h1><p class="text-sm text-gray-500">فواتير الشراء المؤكدة التي تنتظر وصول بضاعتها</p>';
    S.root.prepend(box);
    return;
  }
  box.innerHTML = tabs(list, S.tab, 'data-inv-tab');
  box.querySelectorAll('[data-inv-tab]').forEach((b) => b.addEventListener('click', () => {
    if (S.tab === b.dataset.invTab) return;
    S.tab = b.dataset.invTab;
    sessionStorage.setItem('inv_tab', S.tab);
    S.movesData = null;
    drawTabs();
    drawHead();
    drawStats();
    drawContent();
  }));
}

const isReceiptSearch = () => S.tab === 'receipts' || (S.tab === 'log' && S.logSub === 'receipt-log');

function drawHead() {
  const box = $root('[data-inv-head]');
  if (!box) return;
  if (S.tab === 'warehouses') { box.innerHTML = ''; return; }
  const manage = S.ctx.can('inventory.manage');
  const isAdmin = S.ctx.can('admin');
  const rs = isReceiptSearch();
  const placeholder = (S.tab === 'log' && S.logSub === 'receipt-log') ? 'بحث بالفاتورة أو المورد أو المنتج...' : S.tab === 'receipts' ? 'بحث برقم الفاتورة...' : 'ابحث بالمنتج...';
  const bal = S.tab === 'balances';
  box.innerHTML = `<div class="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
    <div class="flex flex-col md:flex-row flex-wrap items-stretch md:items-center gap-2 md:gap-4 flex-1 w-full">
      <div class="w-full md:flex-1 md:min-w-[200px]">${searchInput({ value: rs ? S.receiptSearch : S.search, placeholder, attrs: 'data-search' })}</div>
      ${!rs ? `<div class="w-full md:w-36">${selectField({ attrs: 'data-whf', options: [{ value: '', label: 'كل المخازن' }, ...S.warehouses.map((w) => ({ value: w.id, label: w.name }))], value: S.warehouseFilter })}</div>` : ''}
      ${bal ? `<div class="w-full md:w-40">${selectField({ attrs: 'data-sort-sel', options: [{ value: 'balance-desc', label: '⬇️ الأكثر كراتين' }, { value: 'balance-asc', label: '⬆️ الأقل كراتين' }, { value: 'pieces-desc', label: '⬇️ الأكثر قطعاً' }, { value: 'pieces-asc', label: '⬆️ الأقل قطعاً' }], value: `${S.sortBy}-${S.sortDir}` })}</div>
        <div class="w-full md:w-36">${selectField({
    attrs: 'data-lastf',
    options: [{ value: '', label: '📅 كل الحركات' }, { value: 'today', label: '🟢 اليوم' }, { value: 'week', label: '🔵 آخر أسبوع' }, { value: 'month', label: '🟡 آخر شهر' }, { value: 'old', label: '🔴 أكثر من شهر' }, { value: 'never', label: '⚪ بدون حركة' }],
    value: S.lastMovementFilter,
  })}</div>
        <label class="flex items-center gap-2 px-3 py-2 bg-white border border-gray-200 rounded-lg cursor-pointer hover:bg-gray-50 select-none"><input type="checkbox" data-noneg ${S.excludeNegative ? 'checked' : ''} class="w-4 h-4 accent-red-600"><span class="text-sm text-gray-700 whitespace-nowrap">استبعاد السالب</span></label>` : ''}
    </div>
    ${!rs ? `<div class="flex gap-2 w-full lg:w-auto justify-end sm:mt-0 mt-2 flex-wrap">
      ${btn('secondary', 'md', `${ic('search', 'w-4 h-4 ml-1')}تحديث`, 'data-refresh')}
      ${isAdmin ? btn('secondary', 'md', `${ic('refresh-cw', 'w-4 h-4 ml-1')}إعادة الحساب`, 'data-rebuild title="إعادة حساب كل الأرصدة من الحركات"') : ''}
      ${manage ? btn('secondary', 'md', `${ic('arrow-left-right', 'w-5 h-5 ml-1')}تحويل بين المخازن`, 'data-transfer') : ''}
      ${manage ? btn('primary', 'md', `${ic('plus', 'w-5 h-5 ml-1')}تسوية مخزون`, 'data-adjust') : ''}
    </div>` : ''}
    ${S.tab === 'receipts' || (S.tab === 'log' && ['receipt-log', 'piece-movements'].includes(S.logSub)) ? `<div class="flex w-full md:w-auto justify-end mt-2 md:mt-0">${btn('secondary', 'md', `${ic('search', 'w-4 h-4 ml-1')}تحديث`, 'data-subrefresh')}</div>` : ''}
  </div>`;
  const search = box.querySelector('[data-search]');
  const clear = box.querySelector('[data-sclear]');
  const onSearch = debounce(() => {
    if (S.tab === 'balances') { drawStats(); drawContent(); return; }
    if (S.tab === 'settlements') { renderSettlements(S, $root('[data-inv-content]'), false); return; }
    if (S.tab === 'log') {
      S.movementPage = 0; S.pieceMovePage = 0; S.logPage = 0;
      loadSub(S, $root('[data-logbody]'));
      return;
    }
    if (S.tab === 'receipts') drawContent();
  }, 300);
  search.addEventListener('input', () => {
    if (isReceiptSearch()) S.receiptSearch = search.value; else S.search = search.value;
    clear.classList.toggle('hidden', !search.value);
    onSearch();
  });
  clear.addEventListener('click', () => {
    search.value = '';
    search.dispatchEvent(new Event('input'));
    search.focus();
  });
  box.querySelector('[data-whf]')?.addEventListener('change', async (e) => {
    S.warehouseFilter = e.target.value ? Number(e.target.value) : '';
    S.movementPage = 0; S.pieceMovePage = 0;
    if (S.tab === 'balances') {
      S.expandedFlow = null;
      await fetchBalances();
      drawStats(); drawContent();
    } else if (S.tab === 'log') loadSub(S, $root('[data-logbody]'));
    else if (S.tab === 'settlements') renderSettlements(S, $root('[data-inv-content]'), false);
    else fetchBalances();
  });
  box.querySelector('[data-sort-sel]')?.addEventListener('change', (e) => {
    const [by, dir] = e.target.value.split('-');
    S.sortBy = by; S.sortDir = dir;
    drawContent();
  });
  box.querySelector('[data-lastf]')?.addEventListener('change', (e) => { S.lastMovementFilter = e.target.value; drawStats(); drawContent(); });
  box.querySelector('[data-noneg]')?.addEventListener('change', (e) => { S.excludeNegative = e.target.checked; drawStats(); drawContent(); });
  box.querySelector('[data-refresh]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true);
    S.movesData = null;
    await fetchBase();
    busy(b, false);
    if (S.tab !== 'balances') drawContent();
  });
  box.querySelector('[data-subrefresh]')?.addEventListener('click', () => {
    if (S.tab === 'receipts') drawContent(); else loadSub(S, $root('[data-logbody]'));
  });
  box.querySelector('[data-rebuild]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true);
    try {
      const r = await api.post('/api/inventory/rebuild');
      toast(`قبل: ${r.before.c} كارتون / بعد: ${r.after.c} كارتون${r.before.c === r.after.c && r.before.l === r.after.l ? ' — مطابق ✓' : ''}`, 'ok', 6000);
      await S.reloadBalances();
    } catch (_) { /* الخطأ ظاهر */ }
    busy(b, false);
  });
  box.querySelector('[data-transfer]')?.addEventListener('click', async (e) => {
    if (activeWh().length < 2) { toast('تحتاج مخزنين على الأقل — أضف مخزناً من تبويب «المخازن»', 'err'); return; }
    const b = e.currentTarget;
    busy(b, true);
    try {
      openTransfer({
        warehouses: activeWh(), products: await products(), balances: S.balances, onSaved: afterStockWrite,
      });
    } catch (_) { /* الخطأ ظاهر */ }
    busy(b, false);
  });
  box.querySelector('[data-adjust]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true);
    try { openAdjustment({ warehouses: activeWh(), products: await products(), onSaved: afterStockWrite }); } catch (_) { /* الخطأ ظاهر */ }
    busy(b, false);
  });
}

// بعد تسوية/تحويل/فك/إغلاق: الأرصدة + المحتوى الحالي
function afterStockWrite() {
  S.movesData = null;
  S.reloadBalances().then(() => { if (S.tab === 'log') drawContent(); });
}

async function drawContent() {
  const box = $root('[data-inv-content]');
  if (!box) return;
  if (S.tab === 'balances') {
    if (S.loading) { box.innerHTML = `<div class="flex items-center justify-center py-12">${spinner('lg')}</div>`; return; }
    renderBalances(S, box, {
      onAdjust: async (b) => {
        openAdjustment({
          warehouses: activeWh(), products: await products(), preset: { productId: Number(b.product_id), warehouseId: Number(b.warehouse_id), mode: 'carton' }, onSaved: afterStockWrite,
        });
      },
      onCarton: (op, b) => openCartonOp({ op, row: b, onSaved: afterStockWrite }),
    });
    return;
  }
  if (S.tab === 'receipts') { await renderReceipts(S, box); return; }
  if (S.tab === 'log') { renderLog(S, box); return; }
  if (S.tab === 'settlements') { box.innerHTML = ''; await renderSettlements(S, box); return; }
  if (S.tab === 'warehouses') {
    box.innerHTML = `<div class="flex items-center justify-center py-12">${spinner('lg')}</div>`;
    await renderWarehouses(S, box);
    S.warehouses = await warehousesCached(true);
  }
}

