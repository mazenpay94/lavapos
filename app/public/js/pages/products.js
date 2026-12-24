// © 2026 Lava Tools — MIT License (see LICENSE)
// المنتجات — مثل صفحة المنتجات بالبرنامج الحالي:
// تابا «المنتجات» و«سجل» (للأدمن)، البحث، فلتر الحالة (الكل/نشط/متوقف/مؤرشف للأدمن)، A-Z، رصيده موجود، رصيد صفر، الراكد،
// استيراد إكسل بالعملة، أرشف تلقائي، إضافة منتج؛ الجدول بأعمدته (الكود، الاسم والرصيد، المجهز بقائمة بحث، الكلفة الحية، سعر البيع،
// سعر القطعة، الربح ونسبته، آخر تعديل، الحالة والراكد، الإطفاء التلقائي، الأزرار)، البطاقات للموبايل، والإحصائيات
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import {
  twModal, twConfirm, twPlain, btnCls,
} from '../tw.js';
import {
  esc, ic, twBadge, fmtAmount, formatDate, parseDate, oneLine, copyText, productText, PRODUCTS_GRID_COLS,
  getSalesActivity, stagnantTitle, getProductDerived, autoDisableSwitch, supplierLabel,
} from '../products/shared.js';
import { openProductForm } from '../products/form.js';
import { renderChangeLog } from '../products/log.js';

let S = null;
let SUP = null;
const CHUNK = 120;

// «الكل» = نشط + متوقف بلا المؤرشف؛ «مؤرشف» صنف قائم بذاته للأدمن فقط
const STATUS_OPTIONS = [
  { value: 'all', label: 'الكل' },
  { value: 'active', label: '✅ نشط فقط' },
  { value: 'inactive', label: '⏸️ متوقف فقط' },
];
const ARCHIVED_OPTION = { value: 'archived', label: '🗄️ مؤرشف' };
const OFF = 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50';
const spinnerLg = `<div class="flex items-center justify-center py-12">${ic('loader-2', 'animate-spin text-primary-600 w-8 h-8')}</div>`;

function ensureCss(ver) {
  if (document.querySelector('link[data-css="products"]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = `/css/products.css?v=${encodeURIComponent(ver || '')}`;
  l.dataset.css = 'products';
  document.head.appendChild(l);
}

export function destroy() {
  closeSupMenu();
  if (!S) return;
  S.dead = true;
  S.cleanups.forEach((f) => { try { f(); } catch (_) { /* ignore */ } });
  S = null;
}

export async function render(el, ctx) {
  destroy();
  ensureCss(ctx.state.version);
  const mq = window.matchMedia('(max-width: 767px)');
  S = {
    el,
    ctx,
    isAdmin: ctx.can('admin'),
    canEdit: ctx.can('products.edit'),
    canCost: ctx.can('orders.costs') || ctx.can('products.edit'),
    tab: 'products',
    products: [],
    suppliers: [],
    loading: true,
    refreshing: false,
    importing: false,
    search: '',
    status: 'active',
    sortAZ: false,
    zeroOnly: false,
    inStockOnly: false,
    stagnantOnly: false,
    usdRate: 1500,
    view: [],
    shown: 0,
    mobile: mq.matches,
    dead: false,
    cleanups: [],
  };
  const onMq = () => { if (!S) return; S.mobile = mq.matches; redraw(true); };
  mq.addEventListener('change', onMq);
  S.cleanups.push(() => mq.removeEventListener('change', onMq));
  drawShell();
  await fetchData(false);
}

// ===== الهيكل والتابات =====
function drawShell() {
  const tabs = [['products', 'المنتجات'], ['log', 'سجل']];
  S.el.innerHTML = `<div class="prod-root flex flex-col gap-6" data-root>
    ${S.isAdmin ? `<div class="border-b border-gray-200 w-full overflow-x-auto scrollbar-hide" data-tabs>
      <nav class="-mb-px flex gap-2 md:gap-4 min-w-max px-1 pb-1" aria-label="Tabs">
        ${tabs.map(([id, l]) => `<button type="button" data-tab="${id}" class="py-2.5 md:py-3 px-1 text-xs md:text-sm font-medium border-b-2 transition-colors whitespace-nowrap">${l}</button>`).join('')}
      </nav></div>` : ''}
  </div>`;
  S.el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; drawTabBody(); }));
  drawTabBody();
}

function drawTabBody() {
  const root = S.el.querySelector('[data-root]');
  S.el.querySelectorAll('[data-tab]').forEach((b) => {
    const on = b.dataset.tab === S.tab;
    b.className = `py-2.5 md:py-3 px-1 text-xs md:text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${on ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}`;
  });
  root.querySelectorAll('[data-sec]').forEach((x) => x.remove());
  closeSupMenu();
  if (S.tab === 'log') {
    root.insertAdjacentHTML('beforeend', '<div data-sec class="bg-white rounded-xl shadow-soft border border-gray-100 md:flex-1 md:min-h-0 md:flex md:flex-col" data-logcard></div>');
    renderChangeLog(root.querySelector('[data-logcard]'));
    return;
  }
  root.insertAdjacentHTML('beforeend', `
    <div data-sec class="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 md:gap-4 flex-wrap">
      <div class="flex gap-2 md:gap-3 items-center flex-wrap flex-1">
        <div class="w-full md:max-w-md md:flex-1">
          <div class="relative">
            <div class="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">${ic('search', 'w-5 h-5 text-gray-400')}</div>
            <input type="text" data-search value="${esc(S.search)}" placeholder="ابحث بالاسم أو الكود أو المجهز..."
              class="w-full pl-10 pr-10 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent placeholder:text-gray-400 transition-all duration-200">
            <button type="button" data-clear class="absolute inset-y-0 left-0 pl-3 flex items-center ${S.search ? '' : 'hidden'}">${ic('x', 'w-5 h-5 text-gray-400 hover:text-gray-600')}</button>
          </div>
        </div>
        <div class="flex gap-1.5 items-center flex-wrap">
          ${[...STATUS_OPTIONS, ...(S.isAdmin ? [ARCHIVED_OPTION] : [])].map((o) => `<button type="button" data-st="${o.value}"
            ${o.value === 'archived' ? 'title="المنتجات المؤرشفة — خارج التداول ومخفية عن الموظفين"' : ''}>${o.label}</button>`).join('')}
        </div>
        <button type="button" data-az>A-Z</button>
        <button type="button" data-instock title="المنتجات التي رصيدها أكبر من صفر فقط"></button>
        <button type="button" data-zero></button>
        <button type="button" data-stag title="المنتجات بلا حركة بيع منذ أكثر من أسبوع"></button>
        <span class="text-sm text-gray-500" data-count></span>
        <span class="flex items-center gap-1 text-xs text-gray-400 hidden" title="جارٍ تحديث البيانات" data-refreshing>${ic('refresh-cw', 'w-3.5 h-3.5 animate-spin')}<span>تحديث…</span></span>
      </div>
      <div class="flex items-center gap-2">
        <input type="file" data-file accept=".xlsx,.xls" class="hidden">
        ${S.canEdit ? `<button type="button" data-import class="${btnCls('secondary', 'md')}">${ic('upload', 'w-4 h-4')}<span data-importlbl>استيراد Excel</span></button>` : ''}
        ${S.isAdmin ? `<button type="button" data-autoarch class="${btnCls('secondary', 'md')}" title="يعرض المنتجات الميتة (متوقفة + بلا بيع + رصيد صفر) لأرشفتها دفعة واحدة">${ic('archive', 'w-4 h-4')}أرشف تلقائي</button>` : ''}
        ${S.canEdit ? `<button type="button" data-add class="${btnCls('primary', 'md')}">${ic('plus', 'w-5 h-5')}إضافة منتج</button>` : ''}
      </div>
    </div>
    <div data-sec data-card class="bg-white rounded-xl shadow-soft border border-gray-100 md:flex-1 md:min-h-0 md:flex md:flex-col"></div>`);

  const search = root.querySelector('[data-search]');
  let t = null;
  search.addEventListener('input', () => {
    S.search = search.value;
    root.querySelector('[data-clear]').classList.toggle('hidden', !S.search);
    clearTimeout(t);
    t = setTimeout(() => redraw(false), 120);
  });
  root.querySelector('[data-clear]').addEventListener('click', () => {
    S.search = '';
    search.value = '';
    root.querySelector('[data-clear]').classList.add('hidden');
    redraw(false);
    search.focus();
  });
  root.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => { S.status = b.dataset.st; redraw(false); }));
  root.querySelector('[data-az]').addEventListener('click', () => { S.sortAZ = !S.sortAZ; redraw(false); });
  // «رصيده موجود فقط» و«رصيد صفر» متعاكسان: تفعيل أحدهما يطفئ الآخر
  root.querySelector('[data-instock]').addEventListener('click', () => { S.inStockOnly = !S.inStockOnly; if (S.inStockOnly) S.zeroOnly = false; redraw(false); });
  root.querySelector('[data-zero]').addEventListener('click', () => { S.zeroOnly = !S.zeroOnly; if (S.zeroOnly) S.inStockOnly = false; redraw(false); });
  root.querySelector('[data-stag]').addEventListener('click', () => { S.stagnantOnly = !S.stagnantOnly; redraw(false); });
  root.querySelector('[data-add]')?.addEventListener('click', () => openForm(null));
  root.querySelector('[data-autoarch]')?.addEventListener('click', () => openAutoArchive());
  const file = root.querySelector('[data-file]');
  root.querySelector('[data-import]')?.addEventListener('click', () => file.click());
  file.addEventListener('change', () => {
    const f = file.files && file.files[0];
    file.value = '';
    if (f) chooseImportCurrency(f);
  });
  root.querySelector('[data-card]').addEventListener('click', onCardClick);
  redraw(false);
}

// ===== الفلترة والترتيب =====
function computeView() {
  const term = S.search.toLowerCase();
  const rows = S.products.filter((p) => {
    const matchSearch = !term || String(p.name || '').toLowerCase().includes(term)
      || String(p.sku || '').toLowerCase().includes(term) || String(p.supplier_name || '').toLowerCase().includes(term);
    const arch = !!p.is_archived;
    const matchStatus = S.status === 'archived'
      ? arch
      : arch ? false : S.status === 'all' ? true : S.status === 'active' ? !!p.is_active : !p.is_active;
    const matchZero = !S.zeroOnly || ((Number(p.stock_balance) || 0) === 0 && !Number(p.open_pieces));
    const matchIn = !S.inStockOnly || Number(p.stock_balance) > 0 || Number(p.open_pieces) > 0;
    const matchStag = !S.stagnantOnly || getSalesActivity(p).isStagnant;
    return matchSearch && matchStatus && matchZero && matchIn && matchStag;
  });
  // أبجدي عند التفعيل، وإلا حسب آخر تعديل (الأحدث أولاً)
  if (S.sortAZ) rows.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
  else rows.sort((a, b) => (parseDate(b.updated_at || b.created_at).getTime() || 0) - (parseDate(a.updated_at || a.created_at).getTime() || 0));
  S.view = rows;
}

function syncFilters() {
  const root = S.el.querySelector('[data-root]');
  if (!root) return;
  root.querySelectorAll('[data-st]').forEach((b) => {
    const sel = S.status === b.dataset.st;
    const arch = b.dataset.st === 'archived';
    b.className = `px-3 py-2 border rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${sel ? (arch ? 'bg-amber-600 text-white border-amber-600' : 'bg-blue-600 text-white border-blue-600') : OFF}`;
  });
  const set = (sel, on, onCls, txtOn, txtOff, nowrap = true) => {
    const b = root.querySelector(sel);
    if (!b) return;
    b.className = `px-3 py-2 border rounded-lg text-sm font-medium transition-colors${nowrap ? ' whitespace-nowrap' : ''} ${on ? onCls : OFF}`;
    if (txtOn) b.textContent = on ? txtOn : txtOff;
  };
  set('[data-az]', S.sortAZ, 'bg-blue-600 text-white border-blue-600', null, null, false);
  set('[data-instock]', S.inStockOnly, 'bg-green-600 text-white border-green-600', '✅ الموجود فقط', '✅ رصيده موجود');
  set('[data-zero]', S.zeroOnly, 'bg-red-100 text-red-700 border-red-300', '🔍 صفر فقط', '📦 رصيد صفر');
  set('[data-stag]', S.stagnantOnly, 'bg-red-600 text-white border-red-600', '🔴 راكد فقط', '🔴 الراكد');
  const c = root.querySelector('[data-count]');
  if (c) c.textContent = `(${S.view.length} منتج)`;
  root.querySelector('[data-refreshing]')?.classList.toggle('hidden', !(S.refreshing && !S.loading));
  const il = root.querySelector('[data-importlbl]');
  if (il) il.textContent = S.importing ? 'جاري الاستيراد...' : 'استيراد Excel';
  const ib = root.querySelector('[data-import]');
  if (ib) ib.disabled = S.importing;
}

// ===== الجدول =====
const HEAD = ['الكود', 'اسم المنتج', 'المجهز', 'الكلفة', 'سعر البيع', 'سعر القطعة', 'الربح', 'آخر تعديل', 'الحالة'];

function redraw(keepScroll) {
  if (!S || S.tab !== 'products') return;
  const card = S.el.querySelector('[data-card]');
  if (!card) return;
  const prevScroll = keepScroll ? (card.querySelector('[data-scroll]')?.scrollTop || 0) : 0;
  const prevShown = keepScroll ? S.shown : 0;
  computeView();
  syncFilters();
  closeSupMenu();
  if (S.loading && !S.products.length) { card.innerHTML = spinnerLg; return; }
  if (!S.view.length) {
    card.innerHTML = `<div class="text-center py-12"><h3 class="text-lg font-medium text-gray-900 mb-2">لا يوجد منتجات</h3>
      <p class="text-gray-500 mb-4">${S.search ? 'لم يتم العثور على نتائج' : 'ابدأ بإضافة منتج جديد'}</p></div>`;
    return;
  }
  card.innerHTML = `<div data-scroll class="overflow-auto ${S.mobile ? '' : 'h-full'}" ${S.mobile ? 'style="max-height:calc(100dvh - 220px)"' : ''}>
    <div class="${S.mobile ? 'w-full' : 'min-w-[700px]'}">
      ${S.mobile ? '' : `<div class="prod-head grid bg-gray-50 border-b border-gray-200 sticky top-0 z-10" style="grid-template-columns:${PRODUCTS_GRID_COLS}">
        ${HEAD.map((x) => `<div class="px-3 py-3 text-right text-sm font-medium text-gray-700">${x}</div>`).join('')}
        <div class="px-3 py-3 text-right text-xs font-medium text-gray-700" title="إطفاء المنتج تلقائياً عند نفاد المخزون (الرصيد صفر أو أقل)">إطفاء تلقائي</div>
        <div class="px-3 py-3"></div></div>`}
      <div data-rows></div>
    </div></div>`;
  S.shown = 0;
  appendRows(Math.max(CHUNK, prevShown));
  const sc = card.querySelector('[data-scroll]');
  sc.addEventListener('scroll', () => {
    if (S && S.shown < S.view.length && sc.scrollTop + sc.clientHeight > sc.scrollHeight - 900) appendRows(CHUNK);
    if (SUP) positionSupMenu();
  });
  if (prevScroll) sc.scrollTop = prevScroll;
}

function appendRows(n) {
  const box = S.el.querySelector('[data-rows]');
  if (!box) return;
  const next = S.view.slice(S.shown, S.shown + n);
  box.insertAdjacentHTML('beforeend', next.map((p) => (S.mobile ? cardHtml(p) : rowHtml(p))).join(''));
  S.shown += next.length;
}

const supCell = (p) => {
  const label = supplierLabel(S.suppliers, p.supplier_id);
  return S.canEdit
    ? `<button type="button" data-act="sup" class="bg-transparent border-0 border-b border-transparent hover:border-gray-300 text-sm py-0 px-0 cursor-pointer w-full text-right truncate" title="${esc(label)}">${esc(label)}</button>`
    : `<span class="text-sm block truncate" title="${esc(label)}">${esc(label)}</span>`;
};
const statusBadges = (p, act) => {
  const arch = !!p.is_archived;
  return `${arch ? `<span title="مؤرشف: خارج التداول — مخفي عن الموظفين">${twBadge('مؤرشف', 'warning')}</span>` : twBadge(p.is_active ? 'نشط' : 'متوقف', p.is_active ? 'success' : 'default')}
    ${act.isStagnant && !arch ? `<span title="${esc(stagnantTitle(act.daysSinceSold))}">${twBadge('راكد', 'danger')}</span>` : ''}`;
};
const actionButtons = (p, editTitle = '') => {
  const arch = !!p.is_archived;
  const out = [];
  // المؤرشف لا يُفعَّل مباشرة — يُفكّ أرشيفه أولاً فيرجع «متوقفاً» ثم يُفعَّل
  if (!arch && S.canEdit) {
    out.push(`<button type="button" data-act="toggle" class="p-1.5 rounded-lg ${p.is_active ? 'text-green-500 hover:text-red-600 hover:bg-red-50' : 'text-gray-400 hover:text-green-600 hover:bg-green-50'}" title="${p.is_active ? 'إلغاء التفعيل' : 'تفعيل'}">${ic('package', 'w-4 h-4')}</button>`);
  }
  if (S.isAdmin) {
    out.push(`<button type="button" data-act="archive" class="p-1.5 rounded-lg ${arch ? 'text-amber-600 hover:text-blue-600 hover:bg-blue-50' : 'text-gray-400 hover:text-amber-600 hover:bg-amber-50'}" title="${arch ? 'فك الأرشفة' : 'أرشفة المنتج'}">${ic(arch ? 'archive-restore' : 'archive', 'w-4 h-4')}</button>`);
  }
  if (S.canCost) out.push(`<button type="button" data-act="stats" class="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg" title="إحصائيات المنتج">${ic('trending-up', 'w-4 h-4')}</button>`);
  if (S.canEdit) out.push(`<button type="button" data-act="edit" class="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg"${editTitle ? ` title="${editTitle}"` : ''}>${ic('edit-2', 'w-4 h-4')}</button>`);
  return out.join('');
};

function rowHtml(p) {
  const d = getProductDerived(p);
  const act = getSalesActivity(p);
  const pieces = Number(p.open_pieces) || 0;
  return `<div data-pid="${p.id}" class="prod-row grid items-center border-b border-gray-100 text-sm ${act.isStagnant ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-gray-50'}" style="grid-template-columns:${PRODUCTS_GRID_COLS}">
    <div class="px-3 py-3 font-mono text-gray-600 truncate">
      ${p.archived_sku ? `<span class="text-gray-400 line-through" title="الكود ${esc(p.archived_sku)} تحرّر بالأرشفة وصار متاحاً لمنتج آخر — يرجع لهذا المنتج إذا فكّيت الأرشفة وكان ما زال فاضياً">${esc(p.archived_sku)}</span>` : esc(p.sku)}
      
    </div>
    <div class="px-3 py-3 font-medium text-gray-900 min-w-0">
      <div class="flex items-center gap-1">
        <span class="cursor-pointer hover:text-blue-600 truncate" data-act="copyname" title="انسخ الاسم والكود">${esc(p.name)}</span>
        <button type="button" class="text-gray-400 hover:text-green-600 p-0.5 rounded hover:bg-green-50 flex-shrink-0" title="نسخ تفاصيل المنتج" data-act="copydet">📋</button>
      </div>
      <span class="text-xs text-gray-500 mr-1">${Number(p.stock_balance) || 0} كارتون</span>
      ${pieces ? `<span class="text-xs font-medium ${pieces < 0 ? 'text-red-600' : 'text-orange-600'} mr-1">· ${pieces} قطعة</span>` : ''}${Number(p.pending_audit_qty) > 0 ? `<span class="text-xs text-blue-600 mr-1">· بالطريق ${Number(p.pending_audit_qty)}</span>` : ''}
    </div>
    <div class="px-3 py-3 text-gray-600 min-w-0">${supCell(p)}</div>
    <div class="px-3 py-3 text-gray-900 truncate">${S.canCost ? `${fmtAmount(d.liveCost)} د.ع` : '—'}</div>
    <div class="px-3 py-3 font-medium text-gray-900 truncate">${fmtAmount(p.sell_price_iqd)} د.ع${p.sell_price_usd ? ` <span class="text-xs text-green-600">${Number(p.sell_price_usd)}$</span>` : ''}</div>
    <div class="px-3 py-3 text-gray-700 truncate">${fmtAmount(d.unitSellPrice)} د.ع</div>
    <div class="px-3 py-3">${S.canCost ? twBadge(`${fmtAmount(d.profit)} (${d.profitPercent}%)`, d.profit >= 0 ? 'success' : 'danger') : '—'}</div>
    <div class="px-3 py-3 text-gray-500 truncate">${formatDate(p.updated_at || p.created_at)}</div>
    <div class="px-3 py-3 flex flex-col items-start gap-1">${statusBadges(p, act)}</div>
    <div class="px-3 py-3 flex items-center">${autoDisableSwitch(p, !S.canEdit)}</div>
    <div class="px-3 py-3"><div class="flex gap-1">${actionButtons(p)}</div></div>
  </div>`;
}

function cardHtml(p) {
  const d = getProductDerived(p);
  const act = getSalesActivity(p);
  const arch = !!p.is_archived;
  const pieces = Number(p.open_pieces) || 0;
  return `<div data-pid="${p.id}" class="px-3 py-3 border-b border-gray-100 ${act.isStagnant ? 'bg-red-50 border-r-4 border-r-red-400' : 'bg-white'}">
    <div class="flex items-start justify-between gap-2 mb-2">
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1">
          <span class="font-medium text-gray-900 truncate cursor-pointer hover:text-blue-600" data-act="copyname" title="انسخ الاسم والكود">${esc(p.name)}</span>
          <button type="button" class="text-gray-400 hover:text-green-600 p-0.5 rounded hover:bg-green-50 flex-shrink-0" title="نسخ تفاصيل المنتج" data-act="copydet">📋</button>
        </div>
        <div class="text-[11px] text-gray-400 mt-0.5 truncate"><span class="font-mono">${esc(p.archived_sku || p.sku)}</span><span class="mx-1">·</span>${Number(p.stock_balance) || 0} كارتون
          ${pieces ? `<span class="font-medium ${pieces < 0 ? 'text-red-600' : 'text-orange-600'} mr-1">· ${pieces} قطعة</span>` : ''}${Number(p.pending_audit_qty) > 0 ? `<span class="text-xs text-blue-600 mr-1">· بالطريق ${Number(p.pending_audit_qty)}</span>` : ''}</div>
      </div>
      <div class="flex flex-col items-end gap-1 flex-shrink-0">
        ${arch ? `<span title="مؤرشف: خارج التداول — مخفي عن الموظفين">${twBadge('مؤرشف', 'warning')}</span>` : twBadge(p.is_active ? 'نشط' : 'متوقف', p.is_active ? 'success' : 'default')}
        ${S.canCost ? twBadge(`${fmtAmount(d.profit)} (${d.profitPercent}%)`, d.profit >= 0 ? 'success' : 'danger') : ''}
        ${act.isStagnant && !arch ? `<span title="${esc(stagnantTitle(act.daysSinceSold))}">${twBadge('راكد', 'danger')}</span>` : ''}
      </div>
    </div>
    <div class="mb-2 min-w-0">${supCell(p)}</div>
    <div class="grid grid-cols-3 gap-1 text-[11px] mb-2">
      <div class="flex flex-col min-w-0"><span class="text-gray-400">الكلفة</span><span class="font-medium text-gray-900 truncate">${S.canCost ? `${fmtAmount(d.liveCost)} د.ع` : '—'}</span></div>
      <div class="flex flex-col min-w-0"><span class="text-gray-400">سعر البيع</span><span class="font-medium text-gray-900 truncate">${fmtAmount(p.sell_price_iqd)} د.ع</span></div>
      <div class="flex flex-col min-w-0"><span class="text-gray-400">سعر القطعة</span><span class="text-gray-700 truncate">${fmtAmount(d.unitSellPrice)} د.ع</span></div>
    </div>
    <div class="flex items-center gap-1 justify-end [&>button]:flex-shrink-0">
      <span class="flex items-center gap-1.5 mr-auto min-w-0 text-[11px] text-gray-500" title="إطفاء المنتج تلقائياً عند نفاد المخزون">${autoDisableSwitch(p, !S.canEdit)}<span class="truncate">إطفاء عند النفاد</span></span>
      ${actionButtons(p, 'تعديل')}
    </div>
  </div>`;
}

// ===== أفعال الصف =====
function onCardClick(e) {
  const a = e.target.closest('[data-act]');
  if (!a || a.disabled) return;
  const row = a.closest('[data-pid]');
  if (!row) return;
  const p = S.products.find((x) => x.id === Number(row.dataset.pid));
  if (!p) return;
  const act = a.dataset.act;
  if (act === 'copyname') {
    copyText(`${oneLine(p.name)} ${oneLine(p.sku)}`).then((ok) => toast(ok ? 'تم النسخ' : 'فشل النسخ', ok ? 'ok' : 'err'));
  } else if (act === 'copydet') {
    e.stopPropagation();
    copyText(productText(p.name, p.sku, Number(p.sell_price_iqd) || 0, Number(p.pack_size) || 1, p.unit_price_iqd))
      .then((ok) => toast(ok ? 'تم نسخ التفاصيل!' : 'فشل النسخ', ok ? 'ok' : 'err'));
  } else if (act === 'sup') openSupMenu(a, p);
  else if (act === 'toggle') toggleActive(p);
  else if (act === 'archive') toggleArchive(p);
  else if (act === 'stats') openStats(p);
  else if (act === 'edit') openForm(p);
  else if (act === 'auto') { e.stopPropagation(); toggleAutoDisable(p); }
}

function applyRow(row) {
  if (!S || !row) return;
  const i = S.products.findIndex((x) => x.id === row.id);
  if (i >= 0) S.products[i] = row; else S.products.unshift(row);
  redraw(true);
}

async function toggleActive(p) {
  if (p.is_active) {
    const ok = await twConfirm(`هل تريد إلغاء تفعيل "${p.name}"؟\nلن يظهر في قوائم البيع والشراء.`, { variant: 'danger', confirmText: 'إلغاء التفعيل', cancelText: 'رجوع' });
    if (ok !== true) return;
    try {
      const r = await api.put(`/api/products/${p.id}`, { is_active: false }, { quiet: true });
      applyRow(r.product);
      toast('تم إلغاء تفعيل المنتج', 'ok');
    } catch (err) { toast(err.message || 'خطأ في تغيير حالة المنتج', 'err'); }
    return;
  }
  try {
    const r = await api.put(`/api/products/${p.id}`, { is_active: true }, { quiet: true });
    applyRow(r.product);
    toast('تم تفعيل المنتج', 'ok');
  } catch (err) { toast(err.message || 'خطأ في تغيير حالة المنتج', 'err'); }
}

// الأرشفة وفكّها بتأكيد دائماً — القرار ثقيل (يُخرج المنتج من التداول ويحرّر كوده)
async function toggleArchive(p) {
  const arch = !!p.is_archived;
  const msg = arch
    ? `فك أرشفة "${p.name}"؟\nراح يرجع «متوقف» — تفعيله بضغطة منفصلة بعدها.\nوكوده الأصلي يرجع له إذا كان ما زال فاضياً.`
    : `أرشفة "${p.name}"؟\nراح يختفي عن الموظفين، وينطفئ معها.\nوكوده ${p.sku} يتحرّر ويصير متاحاً لمنتج آخر.\nالفواتير والتقارير القديمة ما تتأثر.`;
  const ok = await twConfirm(msg, { variant: 'danger', confirmText: arch ? 'فك الأرشفة' : 'أرشفة', cancelText: 'رجوع' });
  if (ok !== true) return;
  try {
    const r = await api.put(`/api/products/${p.id}`, { is_archived: !arch }, { quiet: true });
    applyRow(r.product);
    if (!arch) toast(`أُرشف المنتج وتحرّر كوده ${p.sku}`, 'ok');
    else if (r.archived_sku) toast(`فُكّت الأرشفة — لكن كوده الأصلي ${r.archived_sku} صار مأخوذاً، اختَر كوداً جديداً`, 'warn', 7000);
    else toast('فُكّت الأرشفة — المنتج الآن متوقف وكوده رجع له', 'ok');
  } catch (err) { toast(err.message || 'خطأ في تغيير حالة الأرشفة', 'err'); }
}

// مفتاح «الإطفاء التلقائي» بتأكيد مثل قفل — لا يتغيّر شيء إلا بعد التأكيد
async function toggleAutoDisable(p) {
  if (!S.canEdit) return;
  const on = !!p.auto_disable_at_zero;
  const msg = on
    ? `إلغاء «الإطفاء التلقائي عند نفاد المخزون» للمنتج "${p.name}"؟\nلن ينطفئ تلقائياً بعد الآن عند وصول رصيده للصفر.`
    : `تفعيل «الإطفاء التلقائي عند نفاد المخزون» للمنتج "${p.name}"؟\nراح ينطفئ تلقائياً (يصير متوقف) لحظة وصول رصيده صفر أو أقل.`;
  const ok = await twConfirm(msg, { variant: 'danger', confirmText: on ? 'إلغاء الإطفاء التلقائي' : 'تفعيل الإطفاء التلقائي', cancelText: 'رجوع' });
  if (ok !== true) return;
  const next = !on;
  const wasActive = !!p.is_active;
  p.auto_disable_at_zero = next ? 1 : 0;
  redraw(true);
  try {
    const r = await api.put(`/api/products/${p.id}`, { auto_disable_at_zero: next }, { quiet: true });
    applyRow(r.product);
    if (next && wasActive && r.product && !r.product.is_active) toast('فُعّل الإطفاء التلقائي — وأُطفئ المنتج لأن رصيده صفر أو أقل', 'ok');
    else toast(next ? 'فُعّل الإطفاء التلقائي عند نفاد المخزون' : 'أُلغي الإطفاء التلقائي', 'ok');
  } catch (err) {
    p.auto_disable_at_zero = on ? 1 : 0;
    redraw(true);
    toast(err.message || 'خطأ في تغيير الإعداد', 'err');
  }
}

// ===== قائمة المورد بالبحث (تُرسم فوق الصفحة بموضع ثابت) =====
function closeSupMenu() {
  if (!SUP) return;
  SUP.wrap.remove();
  window.removeEventListener('resize', positionSupMenu);
  SUP = null;
}
function positionSupMenu() {
  if (!SUP) return;
  const r = SUP.btn.getBoundingClientRect();
  const m = SUP.wrap.querySelector('[data-menu]');
  const MENU_H = 240;
  const up = r.bottom + MENU_H > window.innerHeight && r.top > MENU_H;
  m.style.right = `${window.innerWidth - r.right}px`;
  if (up) { m.style.bottom = `${window.innerHeight - r.top + 4}px`; m.style.top = ''; } else { m.style.top = `${r.bottom + 4}px`; m.style.bottom = ''; }
}
function openSupMenu(btn, p) {
  if (SUP && SUP.pid === p.id) { closeSupMenu(); return; }
  closeSupMenu();
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="fixed inset-0 z-[9998]" data-bg></div>
    <div data-menu style="position:fixed" class="z-[9999] w-56 bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-hidden">
      <div class="p-2 border-b"><input type="text" data-q class="w-full text-sm border border-gray-300 rounded px-2 py-1 focus:outline-none focus:border-blue-500" placeholder="ابحث عن مورد..."></div>
      <div class="overflow-y-auto max-h-44" data-opts></div>
    </div>`;
  document.body.appendChild(wrap);
  SUP = { wrap, btn, pid: p.id };
  const opts = wrap.querySelector('[data-opts]');
  const draw = (term) => {
    const t = String(term || '').toLowerCase();
    const list = t ? S.suppliers.filter((s) => String(s.name || '').toLowerCase().includes(t) || String(s.code || '').toLowerCase().includes(t)) : S.suppliers;
    opts.innerHTML = `<button type="button" data-sid="0" class="w-full text-right px-3 py-2 text-sm hover:bg-gray-100 text-gray-400">- بدون مورد</button>
      ${list.map((s) => `<button type="button" data-sid="${s.id}" class="w-full text-right px-3 py-2 text-sm hover:bg-blue-50 ${String(p.supplier_id) === String(s.id) ? 'bg-blue-100 font-medium' : ''}">${s.code ? `[${esc(s.code)}] ` : ''}${esc(s.name)}</button>`).join('')}
      ${list.length === 0 ? '<div class="px-3 py-2 text-sm text-gray-400">لا توجد نتائج</div>' : ''}`;
  };
  draw('');
  positionSupMenu();
  window.addEventListener('resize', positionSupMenu);
  const q = wrap.querySelector('[data-q]');
  q.addEventListener('input', () => draw(q.value));
  setTimeout(() => {
    q.focus();
    opts.querySelector('.bg-blue-100')?.scrollIntoView({ block: 'center' });
  }, 20);
  wrap.querySelector('[data-bg]').addEventListener('click', closeSupMenu);
  opts.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sid]');
    if (!b) return;
    const sid = Number(b.dataset.sid);
    closeSupMenu();
    try {
      const r = await api.put(`/api/products/${p.id}`, { supplier_id: sid || null }, { quiet: true });
      applyRow(r.product);
      toast('تم تغيير المورد', 'ok');
    } catch (err) { toast(err.message || 'خطأ في تغيير المورد', 'err'); }
  });
}

// ===== إحصائيات المنتج =====
function openStats(p) {
  const m = twPlain(`<div class="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto mx-4">
    <div class="flex items-center justify-between p-5 border-b">
      <div><h2 class="text-lg font-bold text-gray-900">${esc(p.name)}</h2><span class="text-sm text-gray-500">${esc(p.archived_sku || p.sku)}</span></div>
      <button type="button" data-x class="p-2 hover:bg-gray-100 rounded-lg">${ic('x', 'w-5 h-5')}</button>
    </div>
    <div class="p-5" data-body>${spinnerLg}</div></div>`);
  m.el.querySelector('[data-x]').addEventListener('click', () => m.close());
  const body = m.el.querySelector('[data-body]');
  api.get(`/api/products/${p.id}/stats`, { quiet: true }).then((s) => {
    const profit = Number(s.total_profit) || 0;
    const loss = Number(s.total_loss) || 0;
    body.innerHTML = `<div class="space-y-5">
      <div class="grid grid-cols-3 gap-3">
        <div class="bg-green-50 border border-green-200 rounded-xl p-4 text-center"><div class="text-2xl font-bold text-green-700">${fmtAmount(s.sold_qty)}</div><div class="text-xs text-green-600 mt-1">🛒 كراتين مباعة</div></div>
        <div class="bg-blue-50 border border-blue-200 rounded-xl p-4 text-center"><div class="text-2xl font-bold text-blue-700">${fmtAmount(s.purchased_qty)}</div><div class="text-xs text-blue-600 mt-1">📦 كراتين مشتراة</div></div>
        <div class="bg-purple-50 border border-purple-200 rounded-xl p-4 text-center"><div class="text-2xl font-bold text-purple-700">${fmtAmount(s.sold_pieces)}</div><div class="text-xs text-purple-600 mt-1">🧩 قطع مباعة</div></div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="bg-yellow-50 border border-yellow-200 rounded-xl p-4 text-center"><div class="text-xl font-bold text-yellow-700">${fmtAmount(s.total_revenue)} د.ع</div><div class="text-xs text-yellow-600 mt-1">💰 إجمالي المبيعات</div></div>
        <div class="border rounded-xl p-4 text-center ${profit >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}">
          <div class="text-xl font-bold ${profit >= 0 ? 'text-emerald-700' : 'text-red-700'}">${fmtAmount(profit)} د.ع</div>
          <div class="text-xs mt-1 ${profit >= 0 ? 'text-emerald-600' : 'text-red-600'}">📈 إجمالي الربح</div></div>
        <div class="border rounded-xl p-4 text-center ${loss > 0 ? 'bg-rose-50 border-rose-200' : 'bg-gray-50 border-gray-200'}">
          <div class="text-xl font-bold ${loss > 0 ? 'text-rose-700' : 'text-gray-500'}">${fmtAmount(loss)} د.ع</div>
          <div class="text-xs mt-1 ${loss > 0 ? 'text-rose-600' : 'text-gray-500'}">📉 إجمالي الخسارة${Number(s.loss_lines) > 0 ? ` (${s.loss_lines} بيع تحت الكلفة)` : ''}</div></div>
        <div class="bg-gray-50 border border-gray-200 rounded-xl p-4 text-center"><div class="text-xl font-bold text-gray-700">${fmtAmount(s.current_stock)}${s.current_loose ? ` <span class="text-sm text-orange-600">+ ${fmtAmount(s.current_loose)} قطعة</span>` : ''}</div><div class="text-xs text-gray-600 mt-1">🏪 المخزون الحالي</div></div>
      </div>
    </div>`;
  }).catch(() => { body.innerHTML = '<p class="text-center text-red-500 py-8">خطأ في جلب البيانات</p>'; });
}

// ===== أرشف تلقائي: معاينة المرشّحين قبل أي تنفيذ =====
function openAutoArchive() {
  const st = {
    months: 3, rows: [], excluded: new Set(), loading: true, running: false,
  };
  const m = twModal({ title: 'أرشفة تلقائية للمنتجات الميتة', size: 'lg', body: '<div data-aa></div>' });
  const box = m.el.querySelector('[data-aa]');
  const draw = () => {
    const sel = st.rows.length - st.excluded.size;
    box.innerHTML = `<div class="p-4 space-y-3">
      <div class="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 leading-6">
        <div class="font-bold mb-1">المقياس: متوقف + بلا بيع منذ ${st.months} أشهر + رصيده صفر أو أقل</div>
        «متوقف» وحده ما يكفي — الإطفاء التلقائي عند نفاد الرصيد يطفئ بضاعة تبيعها فعلاً وتنتظر وصولها، فشرطا البيع والرصيد يستبعدونها.
        <div class="mt-1 text-amber-800">الأرشفة تُحرّر كود المنتج (يُحفظ بـ«الكود المؤرشف» ويرجع إن فكّيت الأرشفة).</div>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        <span class="text-sm text-gray-600">المدة:</span>
        ${[3, 6, 12].map((x) => `<button type="button" data-m="${x}" ${st.loading || st.running ? 'disabled' : ''} class="px-3 py-1.5 border rounded-lg text-sm font-medium disabled:opacity-50 ${st.months === x ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}">${x} أشهر</button>`).join('')}
        <span class="text-sm text-gray-500 mr-auto">${st.loading ? 'جارٍ الحساب…' : `${sel} مؤشَّر من ${st.rows.length}`}</span>
      </div>
      ${st.loading ? `<div class="flex justify-center py-10">${ic('loader-2', 'animate-spin text-primary-600 w-6 h-6')}</div>`
    : st.rows.length === 0 ? '<div class="text-center py-10 text-gray-500 text-sm">ما في منتج يطابق المقياس — ما في شي للأرشفة</div>'
      : `<div class="border border-gray-200 rounded-lg max-h-[45vh] overflow-auto"><table class="w-full text-xs">
          <thead class="bg-gray-50 sticky top-0"><tr class="text-right text-gray-600">
            <th class="px-2 py-2 w-8"><input type="checkbox" data-all ${st.excluded.size === 0 ? 'checked' : ''}></th>
            <th class="px-2 py-2">الكود</th><th class="px-2 py-2">اسم المنتج</th><th class="px-2 py-2">المجهز</th><th class="px-2 py-2">آخر بيعة</th><th class="px-2 py-2">الرصيد</th></tr></thead>
          <tbody>${st.rows.map((r) => {
    const checked = !st.excluded.has(r.id);
    return `<tr class="border-t border-gray-100 ${checked ? '' : 'opacity-40'}">
              <td class="px-2 py-1.5"><input type="checkbox" data-row="${r.id}" ${checked ? 'checked' : ''}></td>
              <td class="px-2 py-1.5 font-mono text-gray-500">${esc(r.sku)}</td>
              <td class="px-2 py-1.5 text-gray-900">${esc(r.name)}</td>
              <td class="px-2 py-1.5 text-gray-500">${esc(r.supplier_name || '—')}</td>
              <td class="px-2 py-1.5 text-gray-500">${r.never_sold ? '<span class="text-rose-600">ما انباع أبداً</span>' : formatDate(r.last_sold_at)}</td>
              <td class="px-2 py-1.5 text-gray-500">${r.stock_balance}</td></tr>`;
  }).join('')}</tbody></table></div>`}
      <div class="flex gap-2 justify-end pt-1">
        <button type="button" data-back class="${btnCls('secondary', 'md')}" ${st.running ? 'disabled' : ''}>رجوع</button>
        <button type="button" data-run class="${btnCls('primary', 'md')}" ${st.loading || st.running || st.rows.length === st.excluded.size ? 'disabled' : ''}>${st.running ? 'جارٍ الأرشفة…' : `أرشفة ${sel} منتج`}</button>
      </div>
    </div>`;
    box.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => { st.months = Number(b.dataset.m); load(); }));
    box.querySelector('[data-all]')?.addEventListener('change', (e) => { st.excluded = e.target.checked ? new Set() : new Set(st.rows.map((r) => r.id)); draw(); });
    box.querySelectorAll('[data-row]').forEach((c) => c.addEventListener('change', () => {
      const id = Number(c.dataset.row);
      if (st.excluded.has(id)) st.excluded.delete(id); else st.excluded.add(id);
      draw();
    }));
    box.querySelector('[data-back]').addEventListener('click', () => { if (!st.running) m.close(); });
    box.querySelector('[data-run]').addEventListener('click', run);
  };
  async function load() {
    st.loading = true;
    st.excluded = new Set();
    draw();
    try {
      const r = await api.get(`/api/products/archive-candidates${qs({ months: st.months })}`, { quiet: true });
      st.rows = r.rows || [];
    } catch (_) {
      st.rows = [];
      toast('تعذّر جلب قائمة المرشّحين', 'err');
    }
    st.loading = false;
    if (box.isConnected) draw();
  }
  async function run() {
    const ids = st.rows.filter((r) => !st.excluded.has(r.id)).map((r) => r.id);
    if (!ids.length) return;
    st.running = true;
    m.esc = false;
    draw();
    try {
      const res = await api.post('/api/products/bulk-archive', { ids }, { quiet: true });
      toast(res.failed.length ? `أُرشف ${res.archived_count} منتج · فشل ${res.failed.length}` : `أُرشف ${res.archived_count} منتج وتحرّرت أكوادها`, res.failed.length ? 'warn' : 'ok');
      m.close();
      await fetchData(true);
    } catch (_) {
      toast('فشلت الأرشفة الجماعية', 'err');
      st.running = false;
      m.esc = true;
      if (box.isConnected) draw();
    }
  }
  load();
}

// ===== استيراد إكسل: اختيار الملف ثم العملة =====
function chooseImportCurrency(file) {
  const m = twModal({
    title: 'عملة الكلفة',
    size: 'sm',
    body: `<div class="p-4 space-y-4">
      <p class="text-sm text-gray-600 text-center">أعمدة الملف: الاسم، التعبئة، كلفة القطعة، سعر بيع الكارتون، سعر بيع القطعة (اختياري)</p>
      <p class="text-sm text-gray-600 text-center">اختر عملة كلفة القطعة في الملف</p>
      <div class="flex gap-3">
        <button type="button" data-c="IQD" class="flex-1 py-3 px-4 rounded-xl border-2 border-blue-500 bg-blue-50 text-blue-700 font-bold text-lg hover:bg-blue-100 transition-colors">🇮🇶 دينار عراقي</button>
        <button type="button" data-c="USD" class="flex-1 py-3 px-4 rounded-xl border-2 border-green-500 bg-green-50 text-green-700 font-bold text-lg hover:bg-green-100 transition-colors">💵 دولار أمريكي</button>
      </div></div>`,
  });
  m.el.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', async () => {
    m.close();
    if (!S) return;
    S.importing = true;
    syncFilters();
    try {
      const r = await api.upload(`/api/products/import-excel${qs({ currency: b.dataset.c })}`, file, { quiet: true });
      toast(`تم استيراد ${r.created} منتج من ${r.total}`, 'ok');
      if (r.errors && r.errors.length) toast(`${r.errors.length} خطأ: ${r.errors.map((x) => `صف ${x.row}: ${x.name}`).join(', ')}`, 'err', 9000);
      fetchData(true);
    } catch (err) {
      toast(err.message || 'خطأ في رفع الملف', 'err');
    } finally {
      if (S) { S.importing = false; syncFilters(); }
    }
  }));
}

// ===== النموذج =====
function openForm(product) {
  openProductForm({
    product,
    suppliers: S.suppliers,
    usdRate: S.usdRate,
    onSaved: () => fetchData(true),
    // منتج موجود من اقتراحات الاسم: يُفعَّل إن كان متوقفاً ثم يُفتح للتعديل
    onNavigate: async (s, modal) => {
      let row = (S && S.products.find((x) => x.id === s.id)) || s;
      if (!row.is_active) {
        try {
          const r = await api.put(`/api/products/${s.id}`, { is_active: true }, { quiet: true });
          row = r.product || { ...row, is_active: 1 };
          toast('تم تفعيل المنتج', 'ok');
          fetchData(true);
        } catch (err) {
          toast(err.message || 'خطأ في تفعيل المنتج', 'err');
          return;
        }
      }
      modal.close();
      openForm(row);
    },
  });
}

// ===== البيانات =====
async function fetchData(silent) {
  if (!S) return;
  if (silent) { S.refreshing = true; syncFilters(); }
  const [pr, sp] = await Promise.allSettled([
    api.get('/api/products?all=1', { quiet: true }),
    api.get('/api/suppliers/brief', { quiet: true }),
  ]);
  if (!S || S.dead) return;
  if (pr.status === 'fulfilled') {
    const d = pr.value;
    S.products = d.rows || [];
    S.usdRate = Number(d.usd_rate) || 1500;
    S.canCost = !!d.can_cost;
  } else if (!silent) {
    toast('خطأ في جلب المنتجات', 'err');
  }
  if (sp.status === 'fulfilled') S.suppliers = sp.value.rows || [];
  S.loading = false;
  S.refreshing = false;
  redraw(silent);
}
