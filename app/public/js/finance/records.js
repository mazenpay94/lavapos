// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويب «سجلات»: سندات القبض، الأرصدة اليومية، التحويلات،
// تغيير الأسعار، الخصومات، البيع بأقل من الكلفة، سجل التعديلات، رأس المال
import { api, qs } from '../api.js';
import { esc, toast } from '../ui.js';
import { twConfirm, btn, busy } from '../tw.js';
import {
  ic, fmtAmount, fmtN, fmtD, fmtShort, card, badge, emptyState, spinner, paginationBar, bindPager, typeInfo,
} from './kit.js';
import {
  openReceipt, openTransferEdit,
} from './modals.js';

const PAGE = 50;
const R = {
  sub: 'receipts', pages: {}, dailyDays: 30, dailyBox: 'all',
};

const th = (t, cls = '') => `<th class="${cls || 'px-2 sm:px-4 py-3 text-right text-sm font-medium text-gray-700'}">${t}</th>`;
const thx = (t, hide = false) => `<th class="${hide ? 'hidden sm:table-cell px-3' : 'px-2 sm:px-3'} py-2 text-right text-xs font-medium text-gray-600">${t}</th>`;

export function renderRecords(el, ctx) {
  const subs = [
    { id: 'receipts', label: 'سندات القبض' },
    { id: 'daily-balances', label: 'الأرصدة اليومية' },
    { id: 'transfers', label: 'التحويلات' },
    { id: 'price-log', label: 'تغيير الأسعار' },
    { id: 'discount-log', label: 'الخصومات' },
    { id: 'below-cost', label: 'بيع بأقل من الكلفة' },
    { id: 'audit-log', label: 'سجل التعديلات' },
    ...(ctx.can('capital') ? [{ id: 'capital', label: 'رأس المال' }] : []),
  ];
  if (!subs.some((s) => s.id === R.sub)) R.sub = subs[0].id;
  el.innerHTML = `<div class="space-y-4">
    <div class="flex flex-wrap gap-2 border-b border-gray-200 pb-2">${subs.map((t) => `<button type="button" data-sub="${t.id}" class="px-3 py-1.5 text-sm rounded-lg transition-colors whitespace-nowrap ${R.sub === t.id ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100'}">${t.label}</button>`).join('')}</div>
    <div data-rbody></div></div>`;
  el.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => { R.sub = b.dataset.sub; renderRecords(el, ctx); }));
  const body = el.querySelector('[data-rbody]');
  const fn = {
    receipts, 'daily-balances': daily, transfers, 'price-log': priceLog, 'discount-log': discountLog, 'below-cost': belowCost, 'audit-log': auditLog, capital,
  }[R.sub];
  body.innerHTML = `<div class="flex items-center justify-center py-12">${spinner('lg')}</div>`;
  fn(body, ctx).catch(() => { if (body.isConnected) body.innerHTML = ''; });
}

const page = (k) => R.pages[k] || 1;
const setPage = (k, p, body, ctx, fn) => { R.pages[k] = p; fn(body, ctx); };

// ===== سندات القبض =====
async function receipts(body, ctx) {
  const p = page('receipts');
  const d = await api.get(`/api/finance/receipts${qs({ limit: PAGE, offset: (p - 1) * PAGE })}`);
  if (!body.isConnected) return;
  body.innerHTML = card(`${d.rows.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      ${th('رقم السند')}${th('التاريخ')}${th('الزبون')}${th('الحساب', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}${th('المبلغ')}
      ${th('النوع', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}${th('إجراءات', 'px-2 sm:px-4 py-3 text-center text-sm font-medium text-gray-700')}</tr></thead>
    <tbody class="divide-y divide-gray-100">${d.rows.map((r, i) => `<tr class="hover:bg-gray-50">
      <td class="px-2 sm:px-4 py-3 text-sm font-medium">#${r.receipt_number}</td>
      <td class="px-2 sm:px-4 py-3 text-sm text-gray-600 whitespace-nowrap">${fmtD(r.created_at)}</td>
      <td class="px-2 sm:px-4 py-3 text-sm text-gray-900 max-w-[110px] sm:max-w-none truncate">${esc(r.customer_name || '-')}</td>
      <td class="hidden sm:table-cell px-4 py-3 text-sm text-gray-600">${esc(r.cash_account_name || '-')}</td>
      <td class="px-2 sm:px-4 py-3 text-sm font-bold whitespace-nowrap ${r.is_refund ? 'text-red-600' : 'text-gray-900'}">${r.currency === 'USD' ? fmtAmount(r.amount_currency, 'USD') : fmtAmount(r.amount_iqd)}</td>
      <td class="hidden sm:table-cell px-4 py-3">${badge(r.is_refund ? 'فرق فاتورة' : 'قبض', r.is_refund ? 'danger' : 'success')}</td>
      <td class="px-2 sm:px-4 py-3 text-center">${ctx.isAdmin ? btn('secondary', 'sm', ic('edit-2', 'w-3 h-3'), `data-edit="${i}"`) : ''}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState('لا توجد سندات')}${paginationBar(p, d.total, PAGE)}`, '', 'none');
  body.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openReceipt({
    receipt: d.rows[Number(b.dataset.edit)], isAdmin: ctx.isAdmin, onSaved: () => { receipts(body, ctx); ctx.onCash(); },
  })));
  bindPager(body, (pg) => setPage('receipts', pg, body, ctx, receipts));
}

// ===== الأرصدة اليومية =====
async function daily(body, ctx) {
  const d = await api.get(`/api/finance/daily-balances${qs({ days: R.dailyDays, box_id: R.dailyBox })}`);
  if (!body.isConnected) return;
  const accs = d.accounts;
  let table;
  if (!d.days.length) table = emptyState('لا توجد أرصدة بعد');
  else if (R.dailyBox !== 'all') {
    const id = Number(R.dailyBox);
    const hasUsd = d.days.some((x) => Number((x.balances_usd || {})[id] || 0) !== 0);
    table = `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b border-gray-200"><tr>${th('التاريخ')}${th('الرصيد الختامي')}${hasUsd ? th('الدولار') : ''}</tr></thead>
      <tbody class="divide-y divide-gray-100">${d.days.map((x) => `<tr class="hover:bg-gray-50"><td class="px-2 sm:px-4 py-3 text-sm font-medium text-gray-900 whitespace-nowrap">${fmtD(x.day)}</td>
        <td class="px-2 sm:px-4 py-3 text-sm font-bold text-gray-900 whitespace-nowrap">${fmtAmount(x.balances[id] || 0)}</td>
        ${hasUsd ? `<td class="px-2 sm:px-4 py-3 text-sm font-bold text-emerald-700 whitespace-nowrap">${Number((x.balances_usd || {})[id] || 0) ? fmtAmount(x.balances_usd[id], 'USD') : '—'}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
  } else {
    const hasUsd = d.days.some((x) => Object.values(x.balances_usd || {}).some((v) => Number(v || 0) !== 0));
    const cols = hasUsd ? 4 : 3;
    table = `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b border-gray-200"><tr>${th('التاريخ')}${th('الصندوق')}${th('الرصيد الختامي')}${hasUsd ? th('الدولار') : ''}</tr></thead>
      <tbody class="divide-y divide-gray-100">${d.days.map((x) => [
    ...accs.map((a) => {
      const bal = x.balances[a.id];
      if (bal === undefined) return '';
      const usd = Number((x.balances_usd || {})[a.id] || 0);
      return `<tr class="hover:bg-gray-50"><td class="px-2 sm:px-4 py-3 text-sm text-gray-700 whitespace-nowrap">${fmtD(x.day)}</td>
          <td class="px-2 sm:px-4 py-3 text-sm text-gray-900 max-w-[110px] sm:max-w-none truncate">${esc(a.name)}${!a.is_active ? '<span class="text-xs text-gray-400 mr-1">(معطّل)</span>' : ''}</td>
          <td class="px-2 sm:px-4 py-3 text-sm font-bold text-gray-900 whitespace-nowrap">${fmtAmount(bal)}</td>
          ${hasUsd ? `<td class="px-2 sm:px-4 py-3 text-sm font-bold text-emerald-700 whitespace-nowrap">${usd ? fmtAmount(usd, 'USD') : '—'}</td>` : ''}</tr>`;
    }),
    `<tr class="bg-blue-50/60"><td colspan="${cols - (hasUsd ? 2 : 1)}" class="px-2 sm:px-4 py-2 text-xs font-medium text-blue-800 whitespace-nowrap">مجموع ${fmtD(x.day)}</td>
        <td class="px-2 sm:px-4 py-2 text-sm font-bold text-blue-900 whitespace-nowrap">${fmtAmount(x.total || 0)}</td>
        ${hasUsd ? `<td class="px-2 sm:px-4 py-2 text-sm font-bold text-emerald-800 whitespace-nowrap">${Number(x.total_usd || 0) ? fmtAmount(x.total_usd, 'USD') : '—'}</td>` : ''}</tr>`,
  ].join('')).join('')}</tbody></table></div>`;
  }
  body.innerHTML = card(`<div class="px-4 py-3 border-b border-gray-200 flex items-center gap-3 flex-wrap">
      <span class="text-sm text-gray-600">الصندوق:</span>
      <select data-box class="px-3 py-1 text-sm rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-500"><option value="all">كل الصناديق</option>
        ${accs.map((a) => `<option value="${a.id}" ${String(a.id) === String(R.dailyBox) ? 'selected' : ''}>${esc(a.name)}${!a.is_active ? ' (معطّل)' : ''}</option>`).join('')}</select>
      <span class="text-sm text-gray-600 mr-2">المدة:</span>
      ${[7, 30, 90, 180].map((n) => `<button type="button" data-days="${n}" class="px-3 py-1 text-sm rounded-lg transition-colors ${R.dailyDays === n ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100 border border-gray-200'}">${n} يوم</button>`).join('')}
    </div>${table}`, '', 'none');
  body.querySelector('[data-box]').addEventListener('change', (e) => { R.dailyBox = e.target.value; daily(body, ctx); });
  body.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => { R.dailyDays = Number(b.dataset.days); daily(body, ctx); }));
}

// ===== التحويلات =====
async function transfers(body, ctx) {
  const p = page('transfers');
  const d = await api.get(`/api/finance/transfers${qs({ limit: PAGE, offset: (p - 1) * PAGE })}`);
  if (!body.isConnected) return;
  body.innerHTML = card(`${d.rows.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      ${th('رقم التحويل')}${th('التاريخ')}${th('من', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}${th('إلى', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}
      ${th('المبلغ')}${th('ملاحظة', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}${th('إجراءات', 'px-2 sm:px-4 py-3 text-center text-sm font-medium text-gray-700')}</tr></thead>
    <tbody class="divide-y divide-gray-100">${d.rows.map((t, i) => `<tr class="hover:bg-gray-50"><td class="px-2 sm:px-4 py-3 text-sm font-medium">#${t.transfer_number}</td>
      <td class="px-2 sm:px-4 py-3 text-sm text-gray-600 whitespace-nowrap">${fmtD(t.created_at)}</td>
      <td class="hidden sm:table-cell px-4 py-3 text-sm text-gray-900">${esc(t.from_account_name)}</td><td class="hidden sm:table-cell px-4 py-3 text-sm text-gray-900">${esc(t.to_account_name)}</td>
      <td class="px-2 sm:px-4 py-3 text-sm font-medium text-gray-900 whitespace-nowrap">${fmtAmount(t.amount, t.currency_code)}</td>
      <td class="hidden sm:table-cell px-4 py-3 text-sm text-gray-500">${esc(t.note || '-')}</td>
      <td class="px-2 sm:px-4 py-3 text-center">${btn('secondary', 'sm', ic('edit-2', 'w-3 h-3'), `data-edit="${i}"`)}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState('لا توجد تحويلات')}${paginationBar(p, d.total, PAGE)}`, '', 'none');
  body.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openTransferEdit({
    transfer: d.rows[Number(b.dataset.edit)], isAdmin: ctx.isAdmin, onSaved: () => { transfers(body, ctx); ctx.onCash(); },
  })));
  bindPager(body, (pg) => setPage('transfers', pg, body, ctx, transfers));
}

// ===== سجلات بجداول: تغيير الأسعار / الخصومات / البيع بأقل من الكلفة / سجل التعديلات =====
async function logTable(body, ctx, kind, fn, render) {
  const p = page(kind);
  const d = await api.get(`/api/finance/logs/${kind}${qs({ limit: PAGE, offset: (p - 1) * PAGE })}`);
  if (!body.isConnected) return;
  body.innerHTML = card(render(d) + paginationBar(p, d.total, PAGE));
  bindPager(body, (pg) => setPage(kind, pg, body, ctx, fn));
}

function priceLog(body, ctx) {
  return logTable(body, ctx, 'prices', priceLog, (d) => `<div class="flex items-center justify-between mb-4"><h3 class="text-lg font-bold text-gray-900">سجل تغيير الأسعار</h3><span class="text-sm text-gray-500">${d.total} تغيير</span></div>
    ${d.rows.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b"><tr>${thx('التاريخ')}${thx('المنتج')}${thx('الكود', true)}${thx('سعر البيع القديم', true)}${thx('سعر البيع الجديد')}${thx('الفرق', true)}${thx('سعر القطعة القديم', true)}${thx('سعر القطعة الجديد', true)}${thx('الموظف', true)}</tr></thead>
    <tbody>${d.rows.map((r) => {
    const diff = Number(r.new_sell_price_iqd) - Number(r.old_sell_price_iqd);
    return `<tr class="border-b hover:bg-gray-50"><td class="px-2 sm:px-3 py-2 text-xs text-gray-500 whitespace-nowrap">${fmtShort(r.created_at)}</td>
        <td class="px-2 sm:px-3 py-2 text-sm font-medium text-gray-900 max-w-[110px] sm:max-w-none truncate">${esc(r.product_name || '-')}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-500 font-mono">${esc(r.product_sku || '-')}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.old_sell_price_iqd)}</td><td class="px-2 sm:px-3 py-2 text-sm font-mono whitespace-nowrap">${fmtN(r.new_sell_price_iqd)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono font-bold ${diff > 0 ? 'text-green-600' : diff < 0 ? 'text-red-600' : 'text-gray-400'}">${diff > 0 ? '+' : ''}${fmtN(diff)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.old_unit_price_iqd)}</td><td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.new_unit_price_iqd)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-600">${esc(r.changed_by_name || '-')}</td></tr>`;
  }).join('')}</tbody></table></div>` : emptyState('لا توجد تغييرات أسعار مسجلة')}`);
}

function discountLog(body, ctx) {
  return logTable(body, ctx, 'discounts', discountLog, (d) => `<div class="flex items-center justify-between mb-4"><h3 class="text-lg font-bold text-gray-900">سجل الخصومات على الفواتير</h3><span class="text-sm text-gray-500">${d.total} خصم</span></div>
    ${d.rows.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b"><tr>${thx('التاريخ')}${thx('رقم الفاتورة')}${thx('الزبون', true)}${thx('المنتج')}${thx('الكمية', true)}${thx('سعر الوحدة', true)}${thx('المجموع', true)}${thx('الخصم')}${thx('الصافي', true)}${thx('الموظف', true)}</tr></thead>
    <tbody>${d.rows.map((r) => {
    const pct = Number(r.subtotal_iqd) > 0 ? Math.round((Number(r.discount_iqd) / Number(r.subtotal_iqd)) * 100) : 0;
    return `<tr class="border-b hover:bg-gray-50"><td class="px-2 sm:px-3 py-2 text-xs text-gray-500 whitespace-nowrap">${fmtShort(r.created_at)}</td>
        <td class="px-2 sm:px-3 py-2 text-sm font-medium text-blue-600">${esc(r.order_code)}</td><td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-900">${esc(r.customer_name || '-')}</td>
        <td class="px-2 sm:px-3 py-2 text-sm text-gray-700 max-w-[110px] sm:max-w-none truncate">${esc(r.product_name || '-')}${r.product_sku ? `<span class="text-xs text-gray-400 mr-1">(${esc(r.product_sku)})</span>` : ''}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.qty)}</td><td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.unit_price_iqd)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.subtotal_iqd)}</td>
        <td class="px-2 sm:px-3 py-2 text-sm font-mono font-bold text-red-600 whitespace-nowrap">-${fmtN(r.discount_iqd)}<span class="text-xs text-red-400 mr-1">(${pct}%)</span></td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono font-bold">${fmtN(r.total_iqd)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-600">${esc(r.created_by_name || '-')}</td></tr>`;
  }).join('')}</tbody></table></div>` : emptyState('لا توجد خصومات مسجلة')}`);
}

function belowCost(body, ctx) {
  return logTable(body, ctx, 'below-cost', belowCost, (d) => {
    return `<div class="flex items-center justify-between mb-4"><h3 class="text-lg font-bold text-gray-900">مبيعات بسعر أقل من الكلفة</h3><div class="flex items-center gap-3"><span class="text-sm text-gray-500">${d.total} سطر بيع</span>
      ${d.rows.length ? `<span class="text-sm font-bold text-red-600">إجمالي الخسارة: ${fmtN(d.rows.reduce((s, r) => s + Number(r.total_loss || 0), 0))} د.ع</span>` : ''}</div></div>
    ${d.rows.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-red-50 border-b"><tr>${thx('التاريخ')}${thx('رقم الفاتورة')}${thx('الزبون', true)}${thx('المنتج')}${thx('الكمية', true)}${thx('الكلفة', true)}${thx('سعر البيع', true)}${thx('خسارة/وحدة', true)}${thx('إجمالي الخسارة')}${thx('الموظف', true)}</tr></thead>
    <tbody>${d.rows.map((r) => {
    return `<tr class="border-b hover:bg-red-50/50"><td class="px-2 sm:px-3 py-2 text-xs text-gray-500 whitespace-nowrap">${fmtShort(r.created_at)}</td>
        <td class="px-2 sm:px-3 py-2 text-sm font-medium text-blue-600">${esc(r.order_code)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-900">${esc(r.customer_name || '-')}</td>
        <td class="px-2 sm:px-3 py-2 text-sm text-gray-700 max-w-[110px] sm:max-w-none truncate">${esc(r.product_name || '-')}${r.product_sku ? `<span class="text-xs text-gray-400 mr-1">(${esc(r.product_sku)})</span>` : ''}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.qty)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono text-gray-600">${r.cost_iqd_snapshot !== undefined ? fmtN(r.cost_iqd_snapshot) : '—'}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.unit_price_iqd)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono font-bold text-red-600">-${fmtN(r.loss_per_unit)}</td>
        <td class="px-2 sm:px-3 py-2 text-sm font-mono font-bold text-red-700 bg-red-50 whitespace-nowrap">-${fmtN(r.total_loss)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-600">${esc(r.created_by_name || '-')}</td></tr>`;
  }).join('')}</tbody></table></div>` : emptyState('لا توجد مبيعات بسعر أقل من الكلفة')}`;
  });
}

function auditLog(body, ctx) {
  return logTable(body, ctx, 'audit', auditLog, (d) => `<div class="flex items-center justify-between mb-4"><h3 class="text-lg font-bold text-gray-900">سجل التعديلات على الحركات المالية</h3><span class="text-sm text-gray-500">${d.total} تعديل</span></div>
    ${d.rows.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b"><tr>${thx('التاريخ')}${thx('الموظف', true)}${thx('العملية')}${thx('النوع')}${thx('الصندوق', true)}${thx('المبلغ القديم', true)}${thx('المبلغ الجديد')}${thx('الفرق', true)}${thx('الملاحظة القديمة', true)}${thx('الملاحظة الجديدة', true)}</tr></thead>
    <tbody>${d.rows.map((r) => {
    const diff = (Number(r.new_amount) || 0) - (Number(r.old_amount) || 0);
    const t = typeInfo(r.record_type);
    return `<tr class="border-b hover:bg-gray-50"><td class="px-2 sm:px-3 py-2 text-xs text-gray-500 whitespace-nowrap">${fmtShort(r.changed_at)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-medium">${esc(r.changed_by_name || '-')}</td>
        <td class="px-2 sm:px-3 py-2 text-sm"><span class="px-2 py-0.5 rounded text-xs font-medium ${r.action === 'DELETE' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'}">${r.action === 'DELETE' ? 'حذف' : 'تعديل'}</span></td>
        <td class="px-2 sm:px-3 py-2 text-sm"><span class="px-2 py-0.5 rounded text-xs font-medium ${t.color}">${esc(t.label)}</span></td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm text-gray-600">${esc(r.account_name || '-')}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono">${fmtN(r.old_amount || 0)}</td>
        <td class="px-2 sm:px-3 py-2 text-sm font-mono whitespace-nowrap">${fmtN(r.new_amount || 0)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-sm font-mono font-bold ${diff > 0 ? 'text-green-600' : diff < 0 ? 'text-red-600' : 'text-gray-400'}">${diff > 0 ? '+' : ''}${fmtN(diff)}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-xs text-gray-500 max-w-[150px] truncate" title="${esc(r.old_note || '')}">${esc(r.old_note || '-')}</td>
        <td class="hidden sm:table-cell px-3 py-2 text-xs text-gray-500 max-w-[150px] truncate" title="${esc(r.new_note || '')}">${esc(r.new_note || '-')}</td></tr>`;
  }).join('')}</tbody></table></div>` : emptyState('لا توجد تعديلات')}`);
}

// ===== رأس المال =====
async function capital(body, ctx) {
  const d = await api.get('/api/capital');
  if (!body.isConnected) return;
  const c = d.live;
  const a = c.assets;
  const l = c.liabilities;
  const cash = a.cash_iqd + a.cash_usd_iqd;
  const stock = a.stock_iqd;
  const debts = a.customer_debts_iqd;
  const recs = d.snapshots || [];
  const line = (label, v, cls = '') => `<div class="flex justify-between py-1 text-sm"><span class="text-gray-600">${label}</span><span class="font-bold ${cls}">${fmtN(v)}</span></div>`;
  body.innerHTML = `<div class="space-y-4">
    <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
      <div class="bg-blue-50 border border-blue-200 rounded-lg p-3"><p class="text-xs text-blue-600">النقد</p><p class="text-lg font-bold text-blue-800">${fmtN(cash)}</p></div>
      <div class="bg-purple-50 border border-purple-200 rounded-lg p-3"><p class="text-xs text-purple-600">المخزون</p><p class="text-lg font-bold text-purple-800">${fmtN(stock)}</p></div>
      <div class="bg-orange-50 border border-orange-200 rounded-lg p-3"><p class="text-xs text-orange-600">ديون الزبائن</p><p class="text-lg font-bold text-orange-800">${fmtN(debts)}</p></div>
      <div class="bg-green-50 border border-green-200 rounded-lg p-4"><p class="text-xs text-green-600">رأس المال الحالي</p><p class="text-2xl font-bold text-green-800">${fmtN(c.capital_iqd)} <span class="text-sm">د.ع</span></p></div>
    </div>
    <div class="flex items-center justify-between">${btn('primary', 'md', '📌 تسجيل رأس المال اليوم', 'data-rec')}
      <p class="text-xs text-gray-500">يُحسب تلقائياً من التقارير (أصول - التزامات). الضغط يحفظ لقطة بتاريخ اليوم.</p></div>
    ${card(`<details><summary class="cursor-pointer text-sm font-bold text-gray-700">تفصيل الحساب (الأصول والالتزامات)</summary>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 mt-3"><div><h4 class="text-sm font-bold text-green-700 mb-1">الأصول — ${fmtN(c.total_assets_iqd)}</h4>
        ${line('نقد بالدينار', a.cash_iqd)}${line(`نقد بالدولار (${fmtN(a.cash_usd)} $ × ${fmtN(c.usd_rate)})`, a.cash_usd_iqd)}${line('المخزون بكلفته', a.stock_iqd)}
        ${line(`ديون الزبائن${a.customer_debts_usd ? ` (منها ${fmtN(a.customer_debts_usd)} $ × ${fmtN(c.usd_rate)})` : ''}`, a.customer_debts_iqd)}
        ${line('سلف عند الموردين', a.supplier_advances_iqd)}${line('التزامات مدفوعة مقدماً', a.commitments_prepaid_iqd)}</div>
      <div><h4 class="text-sm font-bold text-red-700 mb-1">الالتزامات — ${fmtN(c.total_liabilities_iqd)}</h4>
        ${line('ديون الموردين', l.supplier_debts_iqd, 'text-red-600')}${line(`أرصدة دائنة لزبائن${l.customer_credits_usd ? ` (منها ${fmtN(l.customer_credits_usd)} $)` : ''}`, l.customer_credits_iqd, 'text-red-600')}${line('التزامات مستحقة', l.commitments_due_iqd, 'text-red-600')}</div></div></details>`)}
    ${card(recs.length ? `<div class="overflow-x-auto"><table class="w-full sm:min-w-[640px]"><thead class="bg-gray-50 border-b border-gray-200"><tr>${th('التاريخ')}${th('رأس المال')}${th('الفرق عن السابق')}
        ${th('الملاحظة', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}${th('بواسطة', 'hidden sm:table-cell px-4 py-3 text-right text-sm font-medium text-gray-700')}${th('إجراءات', 'px-2 sm:px-4 py-3 text-center text-sm font-medium text-gray-700')}</tr></thead>
      <tbody class="divide-y divide-gray-100">${recs.map((r, i) => {
    const prev = recs[i + 1];
    const diff = prev ? Number(r.total_iqd) - Number(prev.total_iqd) : 0;
    return `<tr class="hover:bg-gray-50"><td class="px-2 sm:px-4 py-3 text-sm font-medium whitespace-nowrap">${fmtD(r.record_date)}</td>
          <td class="px-2 sm:px-4 py-3 text-sm font-bold text-gray-900 whitespace-nowrap">${fmtN(r.total_iqd)} د.ع</td>
          <td class="px-2 sm:px-4 py-3 text-sm whitespace-nowrap">${prev ? `<span class="font-bold ${diff > 0 ? 'text-green-600' : diff < 0 ? 'text-red-600' : 'text-gray-400'}">${diff > 0 ? '+' : ''}${fmtN(diff)}</span>` : '<span class="text-gray-300">—</span>'}</td>
          <td class="hidden sm:table-cell px-4 py-3 text-sm text-gray-500">${esc(r.note || '—')}</td><td class="hidden sm:table-cell px-4 py-3 text-sm text-gray-500">${esc(r.user_name || '—')}</td>
          <td class="px-2 sm:px-4 py-3 text-center">${ctx.isAdmin ? `<button type="button" data-delcap="${r.id}" class="text-red-500 hover:text-red-700">${ic('trash-2', 'w-4 h-4')}</button>` : ''}</td></tr>`;
  }).join('')}</tbody></table></div>` : emptyState('لا توجد سجلات', 'سجّل رأس المال اليومي أعلاه'), '', 'none')}
  </div>`;
  body.querySelector('[data-rec]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true);
    try { await api.post('/api/capital/snapshot', {}); toast('تم تسجيل رأس المال اليوم', 'ok'); capital(body, ctx); } catch (_) { busy(b, false); }
  });
  body.querySelectorAll('[data-delcap]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await twConfirm('حذف هذا السجل؟', { variant: 'danger', confirmText: 'حذف' }))) return;
    await api.del(`/api/capital/snapshots/${b.dataset.delcap}`);
    toast('تم الحذف', 'ok');
    capital(body, ctx);
  }));
}
