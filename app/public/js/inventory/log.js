// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويب «السجل»: الحركات (بالكراتين)، حركات القطع، سجل الاستلام، وتتبع FIFO (قراءة فقط)
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import { twConfirm, twPlain, btn } from '../tw.js';
import {
  esc, ic, badge, card, emptyState, spinner, fmtNum, qtyStr, fmtFull, fmtDay, fmtTime, todayISO, movementLabel, pagerBar,
} from './kit.js';

const PER = 50;
const SUBS = [
  { id: 'movements', label: 'الحركات' },
  { id: 'piece-movements', label: 'حركات القطع' },
  { id: 'receipt-log', label: 'سجل الاستلام' },
  { id: 'fifo-audit', label: '🔍 تتبع FIFO' },
];
const PERIODS = [
  { value: 'today', label: 'اليوم' },
  { value: '7days', label: 'آخر 7 أيام' },
  { value: '30days', label: 'آخر 30 يوم' },
  { value: 'all', label: 'الكل' },
];
// أنواع حركات القطع
const PIECE_TYPES = {
  SALE: ['بيع قطع', 'bg-red-100 text-red-700'],
  POS: ['بيع قطع', 'bg-red-100 text-red-700'],
  CANCEL: ['إلغاء بيع قطع', 'bg-green-100 text-green-700'],
  OPEN: ['فك كارتون', 'bg-blue-100 text-blue-700'],
  CLOSE: ['إغلاق كارتون', 'bg-purple-100 text-purple-700'],
  ADJ_IN: ['تسوية قطع', 'bg-amber-100 text-amber-700'],
  ADJ_OUT: ['تسوية قطع', 'bg-amber-100 text-amber-700'],
  TRANSFER_IN: ['نقل وارد', 'bg-gray-100 text-gray-700'],
  TRANSFER_OUT: ['نقل صادر', 'bg-gray-100 text-gray-700'],
  PURCHASE: ['شراء قطع', 'bg-green-100 text-green-700'],
};

function fromOf(period) {
  if (period === 'all') return '';
  const d = new Date();
  if (period === '7days') d.setDate(d.getDate() - 7);
  if (period === '30days') d.setDate(d.getDate() - 30);
  return todayISO(d);
}

export function renderLog(S, box) {
  box.innerHTML = `<div class="space-y-4"><div class="flex gap-1 bg-gray-100 rounded-lg p-1">${SUBS.map((s) => `<button type="button" data-sub="${s.id}" class="flex-1 px-4 py-2 rounded-md text-sm font-medium transition-colors ${S.logSub === s.id ? 'bg-white text-primary-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'}">${esc(s.label)}</button>`).join('')}</div>
    <div class="space-y-4" data-logbody></div></div>`;
  box.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => {
    if (S.logSub === b.dataset.sub) return;
    S.logSub = b.dataset.sub;
    S.onLogSub();
  }));
  loadSub(S, box.querySelector('[data-logbody]'));
}

export function loadSub(S, body) {
  if (!body) return null;
  if (S.logSub === 'movements') return movements(S, body);
  if (S.logSub === 'piece-movements') return pieceMoves(S, body);
  if (S.logSub === 'receipt-log') return receiptLog(S, body);
  return fifoAudit(S, body);
}

// ===== الحركات =====
async function movements(S, body) {
  const search = S.search.trim();
  const head = (d) => card(`<div class="flex gap-3 items-center flex-wrap"><span class="text-sm font-medium text-gray-700">الفترة:</span>
    ${PERIODS.map((o) => `<button type="button" data-per="${o.value}" class="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${S.movementDateFilter === o.value ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}">${o.label}</button>`).join('')}
    <div class="flex-1"></div><span class="text-sm text-gray-500">${d ? d.total_count : 0} حركة</span>
    ${search && d ? `<span class="text-sm font-bold text-green-600">دخول: +${d.qty_in}</span><span class="text-sm font-bold text-red-600">خروج: ${d.qty_out}</span>
      <span class="text-sm font-bold ${d.net_qty >= 0 ? 'text-blue-600' : 'text-red-600'}">صافي: ${d.net_qty > 0 ? '+' : ''}${d.net_qty}</span>` : ''}</div>`, 'md', 'p-4');
  if (!S.movesData) body.innerHTML = `${head(null)}${card(`<div class="flex items-center justify-center py-12">${spinner('lg')}</div>`, 'none')}`;
  const key = JSON.stringify([S.warehouseFilter, search, S.movementDateFilter, S.movementPage]);
  S.movesKey = key;
  let d;
  try {
    d = await api.get(`/api/inventory/moves${qs({
      warehouse_id: S.warehouseFilter, search: search || undefined, from: fromOf(S.movementDateFilter), limit: PER, offset: S.movementPage * PER,
    })}`, { quiet: true });
  } catch (e) { toast(e.message || 'خطأ في جلب البيانات', 'err'); d = { rows: [], total_count: 0 }; }
  if (S.movesKey !== key || S.tab !== 'log' || S.logSub !== 'movements') return;
  S.movesData = d;
  body.innerHTML = `${head(d)}${card(!d.rows.length ? emptyState('لا توجد حركات') : `<div class="overflow-x-auto"><table class="w-full">
    <thead class="bg-gray-50 border-b border-gray-200"><tr>${['التاريخ', 'المنتج', 'المخزن', 'النوع', 'الكمية', 'الملاحظة'].map((h) => `<th class="px-4 py-3 text-right text-sm font-medium text-gray-700">${h}</th>`).join('')}</tr></thead>
    <tbody class="divide-y divide-gray-100">${d.rows.map((mv) => {
    const { label, variant } = movementLabel(mv.movement_type);
    return `<tr class="hover:bg-gray-50"><td class="px-4 py-3 text-sm text-gray-600">${esc(fmtFull(mv.created_at))}</td>
      <td class="px-4 py-3 text-sm font-medium text-gray-900">${esc(mv.product_name)}</td><td class="px-4 py-3 text-sm text-gray-600">${esc(mv.warehouse_name)}</td>
      <td class="px-4 py-3">${badge(esc(label), variant)}</td>
      <td class="px-4 py-3 text-sm font-medium"><span class="${mv.qty_change > 0 ? 'text-green-600' : 'text-red-600'}">${mv.qty_change > 0 ? '+' : ''}${esc(qtyStr(mv.qty_change))}</span></td>
      <td class="px-4 py-3 text-sm text-gray-500">${esc(mv.note || (mv.order_code ? `فاتورة ${mv.order_code}` : '-'))}</td></tr>`;
  }).join('')}</tbody></table></div>${pagerBar(S.movementPage, d.total_count, PER, 'data-mpg')}`, 'none')}`;
  body.querySelectorAll('[data-per]').forEach((b) => b.addEventListener('click', () => { S.movementDateFilter = b.dataset.per; S.movementPage = 0; movements(S, body); }));
  body.querySelectorAll('[data-mpg]').forEach((b) => b.addEventListener('click', () => { S.movementPage = Number(b.dataset.mpg); movements(S, body); }));
}

// ===== حركات القطع =====
async function pieceMoves(S, body) {
  const search = S.search.trim();
  body.innerHTML = card(`<div class="flex items-center justify-center py-12">${spinner('lg')}</div>`, 'none');
  const key = JSON.stringify([S.warehouseFilter, search, S.pieceMovePage]);
  S.pmKey = key;
  let d;
  try {
    d = await api.get(`/api/inventory/piece-moves${qs({
      warehouse_id: S.warehouseFilter, search: search || undefined, limit: PER, offset: S.pieceMovePage * PER,
    })}`, { quiet: true });
  } catch (e) { toast(e.message || 'خطأ في جلب البيانات', 'err'); d = { rows: [], total_count: 0 }; }
  if (S.pmKey !== key || S.tab !== 'log' || S.logSub !== 'piece-movements') return;
  if (!d.rows.length) { body.innerHTML = card(emptyState('لا توجد حركات قطع'), 'none'); return; }
  const pages = Math.ceil(d.total_count / PER);
  body.innerHTML = card(`<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      <th class="px-4 py-3 text-right text-sm font-medium text-gray-700">التاريخ</th><th class="px-4 py-3 text-right text-sm font-medium text-gray-700">المنتج</th>
      <th class="px-4 py-3 text-right text-sm font-medium text-gray-700">النوع</th><th class="px-4 py-3 text-center text-sm font-medium text-gray-700">الكمية</th>
      <th class="px-4 py-3 text-center text-sm font-medium text-gray-700">قبل</th><th class="px-4 py-3 text-center text-sm font-medium text-gray-700">بعد</th>
      <th class="px-4 py-3 text-right text-sm font-medium text-gray-700">الفاتورة</th><th class="px-4 py-3 text-right text-sm font-medium text-gray-700">ملاحظة</th></tr></thead>
    <tbody class="divide-y divide-gray-100">${d.rows.map((pm) => {
    const tl = PIECE_TYPES[pm.movement_type] || [pm.movement_type, 'bg-gray-100 text-gray-700'];
    return `<tr class="hover:bg-gray-50"><td class="px-4 py-3 text-sm text-gray-600">${esc(fmtFull(pm.created_at))}</td>
      <td class="px-4 py-3 text-sm font-medium text-gray-900">${esc(pm.product_name)} <span class="text-gray-400 text-xs">(${esc(pm.sku)})</span></td>
      <td class="px-4 py-3"><span class="px-2 py-1 rounded-full text-xs font-medium ${tl[1]}">${esc(tl[0])}</span></td>
      <td class="px-4 py-3 text-center font-bold"><span class="${pm.qty_change > 0 ? 'text-green-600' : 'text-red-600'}">${pm.qty_change > 0 ? '+' : ''}${pm.qty_change}</span></td>
      <td class="px-4 py-3 text-center text-sm text-gray-500">${pm.pieces_before}</td><td class="px-4 py-3 text-center text-sm font-medium">${pm.pieces_after}</td>
      <td class="px-4 py-3 text-sm text-blue-600">${esc(pm.order_code || '—')}</td><td class="px-4 py-3 text-sm text-gray-500 max-w-[200px] truncate">${esc(pm.note || '—')}</td></tr>`;
  }).join('')}</tbody></table></div>
    ${d.total_count > PER ? `<div class="flex items-center justify-between px-4 py-3 border-t"><span class="text-sm text-gray-500">${d.total_count} حركة</span><div class="flex gap-2">
      <button type="button" data-ppg="${S.pieceMovePage - 1}" ${S.pieceMovePage === 0 ? 'disabled' : ''} class="px-3 py-1 bg-gray-100 rounded disabled:opacity-50">السابق</button>
      <span class="px-3 py-1 text-sm">${S.pieceMovePage + 1} / ${pages}</span>
      <button type="button" data-ppg="${S.pieceMovePage + 1}" ${(S.pieceMovePage + 1) * PER >= d.total_count ? 'disabled' : ''} class="px-3 py-1 bg-gray-100 rounded disabled:opacity-50">التالي</button></div></div>` : ''}`, 'none');
  body.querySelectorAll('[data-ppg]').forEach((b) => b.addEventListener('click', () => { S.pieceMovePage = Number(b.dataset.ppg); pieceMoves(S, body); }));
}

// ===== سجل الاستلام =====
async function receiptLog(S, body) {
  const search = S.receiptSearch;
  const manage = S.ctx.can('inventory.manage');
  body.innerHTML = `<div class="bg-white rounded-lg shadow p-8 text-center">${spinner('lg')}<p class="mt-4 text-gray-500">جاري التحميل...</p></div>`;
  const key = JSON.stringify([search, S.logPage]);
  S.rlKey = key;
  let d;
  try {
    d = await api.get(`/api/inventory/receipts/log${qs({ search: search || undefined, limit: PER, offset: S.logPage * PER })}`, { quiet: true });
  } catch (_) { d = { rows: [], total: 0 }; }
  if (S.rlKey !== key || S.tab !== 'log' || S.logSub !== 'receipt-log') return;
  if (!d.rows.length) { body.innerHTML = `<div class="bg-white rounded-lg shadow p-8 text-center">${ic('history', 'w-16 h-16 text-gray-300 mx-auto mb-4')}<p class="text-xl font-medium text-gray-700">لا توجد عمليات استلام</p></div>`; return; }
  const paint = () => {
    body.innerHTML = `<div class="bg-white rounded-lg shadow overflow-x-auto"><table class="w-full min-w-[800px]"><thead class="bg-gray-50 border-b"><tr>
        ${[['التاريخ', 'right'], ['الفاتورة', 'right'], ['المورد', 'right'], ['المخزن', 'right'], ['المنتجات', 'center'], ['الكمية', 'center'], ['النقل المدفوع', 'center'], ['المستلم', 'right'], ['الملاحظة', 'right']].map(([h, a]) => `<th class="px-4 py-3 text-${a} text-xs font-medium text-gray-700">${h}</th>`).join('')}
        <th class="px-4 py-3 text-center text-xs font-medium text-gray-700 w-24">إجراء</th></tr></thead>
      <tbody class="divide-y">${d.rows.map((r) => `<tr class="hover:bg-gray-50 cursor-pointer" data-rl="${r.id}">
          <td class="px-4 py-3 text-sm">${esc(fmtDay(r.received_at))}<div class="text-xs text-gray-400">${esc(fmtTime(r.received_at))}</div></td>
          <td class="px-4 py-3 text-sm font-bold" dir="ltr">#${esc(r.invoice_number)}</td><td class="px-4 py-3 text-sm">${esc(r.supplier_name)}</td><td class="px-4 py-3 text-sm">${esc(r.warehouse_name)}</td>
          <td class="px-4 py-3 text-sm text-center">${r.products_count}</td><td class="px-4 py-3 text-sm text-center font-bold text-green-600">${r.total_qty_received}</td>
          <td class="px-4 py-3 text-sm text-center">${(Number(r.transport_paid) || 0) > 0 ? `<span class="font-medium text-emerald-700">${fmtNum(r.transport_paid)}</span>` : r.transport_free ? '<span class="text-green-600 text-xs font-medium">🚚 مجاني</span>' : '<span class="text-gray-400">-</span>'}</td>
          <td class="px-4 py-3 text-sm font-medium text-blue-700">${esc(r.received_by_name || '-')}</td><td class="px-4 py-3 text-sm text-gray-500">${esc(r.note || '-')}</td>
          <td class="px-4 py-3 text-center">${manage ? `<button type="button" data-rundo="${r.id}" class="text-red-600 hover:text-red-800 hover:bg-red-50 px-2 py-1 rounded text-sm">↩️ تراجع</button>` : ''}</td></tr>
        ${S.expandedLog === r.id && r.items ? `<tr><td colspan="10" class="bg-gray-50 px-6 py-3"><table class="w-full text-sm"><thead><tr class="text-xs text-gray-500"><th class="text-right py-1">المنتج</th><th class="text-right py-1">الكود</th><th class="text-center py-1">الكمية المستلمة</th></tr></thead>
          <tbody>${r.items.map((it) => `<tr class="border-t border-gray-200"><td class="py-1 font-medium">${esc(it.product_name)}</td><td class="py-1 text-gray-500">${esc(it.product_sku)}</td><td class="py-1 text-center text-green-600 font-bold">${esc(it.qty_received)}</td></tr>`).join('')}</tbody></table></td></tr>` : ''}`).join('')}</tbody></table></div>
      ${d.total > PER ? `<div class="flex items-center justify-between bg-white rounded-lg shadow p-4">${btn('secondary', 'sm', 'السابق', `data-lpg="${S.logPage - 1}" ${S.logPage === 0 ? 'disabled' : ''}`)}<span class="text-sm text-gray-600">صفحة ${S.logPage + 1} من ${Math.ceil(d.total / PER)}</span>${btn('secondary', 'sm', 'التالي', `data-lpg="${S.logPage + 1}" ${(S.logPage + 1) * PER >= d.total ? 'disabled' : ''}`)}</div>` : ''}`;
    body.querySelectorAll('[data-rl]').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('[data-rundo]')) return;
      const id = Number(tr.dataset.rl);
      S.expandedLog = S.expandedLog === id ? null : id;
      paint();
    }));
    body.querySelectorAll('[data-rundo]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = d.rows.find((x) => x.id === Number(b.dataset.rundo));
      if (!(await twConfirm(`هل تريد التراجع عن هذا الاستلام؟ (فاتورة #${r.invoice_number} - ${r.total_qty_received} قطعة)`, { variant: 'danger', title: 'تراجع عن استلام', confirmText: 'تراجع' }))) return;
      try {
        await api.del(`/api/inventory/receipts/${r.id}`);
        toast('تم التراجع عن الاستلام', 'ok');
        S.pending = null;
        receiptLog(S, body);
        S.reloadBalances?.();
      } catch (_) { /* الخطأ ظاهر */ }
    }));
    body.querySelectorAll('[data-lpg]').forEach((b) => b.addEventListener('click', () => { S.logPage = Number(b.dataset.lpg); receiptLog(S, body); }));
  };
  paint();
}

// ===== تتبع FIFO (قراءة فقط) =====
async function fifoAudit(S, body) {
  body.innerHTML = card(`<div class="p-8 text-center">${spinner('lg')}<p class="mt-4 text-gray-500">جاري التحميل...</p></div>`, 'none');
  let active = []; let tx = [];
  try {
    [active, tx] = await Promise.all([
      api.get('/api/inventory/fifo/drift?limit=200', { quiet: true }),
      api.get('/api/inventory/fifo/drift-moves?limit=100', { quiet: true }).then((x) => x.rows),
    ]);
  } catch (e) { toast(e.message || 'فشل جلب سجل تتبع FIFO', 'err'); }
  if (S.tab !== 'log' || S.logSub !== 'fifo-audit') return;
  const th = (t, a = 'right', sz = 'sm') => `<th class="px-4 py-3 text-${a} text-${sz === 'xs' ? 'xs' : 'sm'} font-medium text-gray-700">${t}</th>`;
  body.innerHTML = `<div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div class="bg-amber-50 border border-amber-200 rounded-xl p-4"><div class="text-amber-700 text-sm font-medium mb-1">⚠️ منتجات منحرفة الآن</div><div class="text-2xl font-bold text-amber-900">${active.length}</div><div class="text-xs text-amber-600 mt-1">drift = balance - SUM(qty_remaining)</div></div>
      <div class="bg-rose-50 border border-rose-200 rounded-xl p-4"><div class="text-rose-700 text-sm font-medium mb-1">📉 إجمالي drift</div><div class="text-2xl font-bold text-rose-900">${fmtNum(Math.round(active.reduce((s, r) => s + Math.abs(Number(r.drift) || 0), 0) * 100) / 100)}</div><div class="text-xs text-rose-600 mt-1">مجموع الفروقات المطلقة</div></div>
      <div class="bg-indigo-50 border border-indigo-200 rounded-xl p-4"><div class="text-indigo-700 text-sm font-medium mb-1">🐛 حركات المنتجات المنحرفة</div><div class="text-2xl font-bold text-indigo-900">${tx.length}</div><div class="text-xs text-indigo-600 mt-1">آخر 100 حركة لمنتجات فيها drift</div></div>
    </div>
    <div class="flex justify-end">${btn('secondary', 'sm', '🔄 تحديث', 'data-frefresh')}</div>
    ${card(`<div class="px-4 py-3 border-b border-gray-200 bg-gray-50 font-medium text-gray-700">الـ drift الفعّال (لكل منتج/مخزن)</div>
      ${!active.length ? '<div class="p-8 text-center text-gray-500">✅ لا يوجد drift — كل المنتجات متطابقة</div>' : `<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
        ${th('المنتج')}${th('الكود')}${th('المخزن')}${th('stock_balance', 'center')}${th('SUM(qty_remaining)', 'center')}${th('drift', 'center')}${th('آخر تغيير')}${th('تايملاين', 'center')}</tr></thead>
        <tbody class="divide-y divide-gray-100">${active.map((r) => `<tr class="hover:bg-gray-50"><td class="px-4 py-3 text-sm font-medium text-gray-900">${esc(r.product_name)}</td><td class="px-4 py-3 text-sm text-gray-600">${esc(r.sku)}</td><td class="px-4 py-3 text-sm text-gray-600">${esc(r.warehouse_name)}</td>
          <td class="px-4 py-3 text-center text-sm">${r.balance}</td><td class="px-4 py-3 text-center text-sm">${r.fifo_total}</td>
          <td class="px-4 py-3 text-center text-sm font-bold"><span class="${Number(r.drift) === 0 ? 'text-green-600' : Number(r.drift) > 0 ? 'text-amber-600' : 'text-red-600'}">${Number(r.drift) > 0 ? '+' : ''}${r.drift}</span></td>
          <td class="px-4 py-3 text-sm text-gray-500">${r.last_change_at ? esc(fmtFull(r.last_change_at)) : '—'}</td>
          <td class="px-4 py-3 text-center"><button type="button" data-tl="${r.product_id}-${r.warehouse_id}" class="text-blue-600 hover:underline text-sm">عرض</button></td></tr>`).join('')}</tbody></table></div>`}`, 'none')}
    ${card(`<div class="px-4 py-3 border-b border-gray-200 bg-gray-50 font-medium text-gray-700">حركات المنتجات المنحرفة (آخر 100)</div>
      ${!tx.length ? '<div class="p-8 text-center text-gray-500">✅ لا توجد حركات لمنتجات منحرفة<div class="text-xs text-gray-400 mt-2">ملاحظة: الانحراف يُحسب من الرصيد الحالي مقابل دفعات FIFO المتبقية.</div></div>' : `<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
        ${th('التاريخ', 'right', 'xs')}${th('المنتج', 'right', 'xs')}${th('المخزن', 'right', 'xs')}${th('Δ stock_movements (قطع)', 'center', 'xs')}${th('من دفعات FIFO (قطع)', 'center', 'xs')}${th('العملية', 'right', 'xs')}${th('الملاحظات', 'right', 'xs')}${th('المراجع', 'right', 'xs')}</tr></thead>
        <tbody class="divide-y divide-gray-100">${tx.map((r) => `<tr class="hover:bg-gray-50"><td class="px-4 py-3 text-xs text-gray-600">${esc(fmtFull(r.started_at))}<div class="text-gray-400">#${r.id}</div></td>
          <td class="px-4 py-3 text-xs font-medium text-gray-900">${esc(r.product_name)}<div class="text-gray-400">${esc(r.sku)}</div></td><td class="px-4 py-3 text-xs text-gray-600">${esc(r.warehouse_name)}</td>
          <td class="px-4 py-3 text-center text-xs">${Number(r.qty_pieces)}</td><td class="px-4 py-3 text-center text-xs">${Number(r.qty_pieces) < 0 ? -Number(r.used_pieces) : '—'}</td>
          <td class="px-4 py-3 text-xs text-gray-600">${esc(movementLabel(r.type).label)}</td>
          <td class="px-4 py-3 text-xs text-gray-500 max-w-[280px] truncate" title="${esc(r.notes || '')}">${esc(r.notes || '—')}</td>
          <td class="px-4 py-3 text-xs text-gray-500">${r.ref_type === 'order' ? `<div>سطر بيع: ${esc(r.ref_id)}</div>` : r.ref_type === 'purchase' ? `<div>فاتورة: ${esc(r.ref_id)}</div>` : ''}
            <button type="button" data-tl="${r.product_id}-${r.warehouse_id}" class="text-blue-600 hover:underline mt-1">تايملاين</button></td></tr>`).join('')}</tbody></table></div>`}`, 'none')}`;
  body.querySelector('[data-frefresh]').addEventListener('click', () => fifoAudit(S, body));
  const names = new Map([...active, ...tx].map((r) => [`${r.product_id}-${r.warehouse_id}`, r.product_name]));
  body.querySelectorAll('[data-tl]').forEach((b) => b.addEventListener('click', () => {
    const [pid, wid] = b.dataset.tl.split('-').map(Number);
    openTimeline(pid, wid, names.get(b.dataset.tl) || '');
  }));
}

// تايملاين مادة/مخزن: الحركات مع الرصيد التراكمي (بالقطع)
async function openTimeline(productId, warehouseId, name) {
  const p = twPlain(`<div class="bg-white rounded-xl shadow-2xl w-full max-w-6xl max-h-[90vh] overflow-hidden flex flex-col m-4" data-panel>
      <div class="px-6 py-4 border-b border-gray-200 flex justify-between items-center"><div><h3 class="text-lg font-bold text-gray-900">تايملاين FIFO — ${esc(name)}</h3>
        <p class="text-xs text-gray-500" data-sub>المنتج #${productId} / المخزن #${warehouseId}</p></div>
        <button type="button" data-x class="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button></div>
      <div class="flex-1 overflow-y-auto" data-tlbody><div class="p-8 text-center">${spinner('lg')}</div></div></div>`, { closeOnOverlay: true });
  p.el.querySelector('[data-x]').addEventListener('click', () => p.close());
  let d;
  try { d = await api.get(`/api/inventory/fifo/timeline${qs({ product_id: productId, warehouse_id: warehouseId, limit: 200 })}`, { quiet: true }); } catch (e) { toast(e.message || 'فشل جلب التايملاين', 'err'); d = { rows: [], fifo_now: 0, balance_now: 0, moves_total: 0 }; }
  const tb = p.el.querySelector('[data-tlbody]');
  // الرصيد (stock_balance) مقابل مجموع الحركات ودفعات FIFO — كلها بالقطع
  const balNow = Number(d.balance_now) || 0;
  p.el.querySelector('[data-sub]').textContent = `المنتج #${productId} / المخزن #${warehouseId} — الرصيد الآن: ${balNow} قطعة · مجموع الحركات: ${Number(d.moves_total) || 0} · FIFO الآن: ${Number(d.fifo_now) || 0} قطعة · drift: ${balNow - (Number(d.fifo_now) || 0)}`;
  if (!d.rows.length) { tb.innerHTML = '<div class="p-8 text-center text-gray-500">لا توجد حركات لهذا المنتج بهذا المخزن.</div>'; return; }
  const th = (t, cls = 'text-gray-700', a = 'right') => `<th class="px-3 py-2 text-${a} text-xs font-medium ${cls}">${t}</th>`;
  tb.innerHTML = `<table class="w-full text-sm"><thead class="bg-gray-50 sticky top-0"><tr>${th('التاريخ')}${th('المصدر')}${th('العملية')}${th('qty_change', 'text-gray-700', 'center')}${th('من الدفعات', 'text-gray-700', 'center')}${th('running balance', 'text-green-700', 'center')}${th('ملاحظة')}</tr></thead>
    <tbody class="divide-y divide-gray-100">${d.rows.map((r) => `<tr class="hover:bg-gray-50"><td class="px-3 py-2 text-xs text-gray-600">${esc(fmtFull(r.occurred_at))}<div class="text-gray-400">#${r.id}</div></td>
      <td class="px-3 py-2 text-xs"><span class="px-2 py-0.5 rounded text-[10px] bg-green-100 text-green-700">حركة</span></td>
      <td class="px-3 py-2 text-xs text-gray-600">${esc(movementLabel(r.movement_type).label)}</td>
      <td class="px-3 py-2 text-center text-xs">${Number(r.qty_change)}</td><td class="px-3 py-2 text-center text-xs">${Number(r.qty_change) < 0 ? -Number(r.used_pieces) : '—'}</td>
      <td class="px-3 py-2 text-center text-xs font-medium text-green-700">${Number(r.running_balance)}</td>
      <td class="px-3 py-2 text-xs text-gray-500 max-w-[300px] truncate" title="${esc(r.note || '')}">${esc(r.note || '—')}</td></tr>`).join('')}</tbody></table>`;
}
