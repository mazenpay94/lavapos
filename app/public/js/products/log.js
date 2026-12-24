// © 2026 Lava Tools — MIT License (see LICENSE)
// سجل تغييرات المنتجات (تاب «سجل» للأدمن) — مثل ProductChangeLog بالبرنامج الحالي:
// مين فعّل/ألغى التفعيل/أرشف/غيّر السعر أو التعبئة أو الكود البديل، ومتى
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import {
  esc, ic, twBadge, fmtAmount, formatDateTime,
} from './shared.js';

const PAGE_SIZE = 50;

function changeMeta(row) {
  switch (row.field) {
    case 'is_active':
      return row.new_value === 'true' ? { label: 'تفعيل', variant: 'success' } : { label: 'إلغاء تفعيل', variant: 'danger' };
    case 'is_archived':
      return row.new_value === 'true' ? { label: 'أرشفة', variant: 'warning' } : { label: 'فك أرشفة', variant: 'success' };
    case 'auto_disable_at_zero':
      return row.new_value === 'true' ? { label: 'تأشير إطفاء تلقائي', variant: 'default' } : { label: 'إلغاء الإطفاء التلقائي', variant: 'default' };
    case 'sell_price_iqd':
      return { label: 'سعر البيع', variant: 'warning' };
    case 'unit_price_iqd':
      return { label: 'سعر القطعة', variant: 'warning' };
    case 'sell_price_usd':
      return { label: 'سعر البيع بالدولار', variant: 'warning' };
    case 'unit_price_usd':
      return { label: 'سعر القطعة بالدولار', variant: 'warning' };
    case 'pack_size':
      return { label: 'التعبئة', variant: 'default' };
    case 'alt_code':
      return { label: 'الكود البديل', variant: 'default' };
    default:
      return { label: row.field, variant: 'default' };
  }
}

function amount(v) {
  if (v === null || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? fmtAmount(n) : esc(v);
}

function valueChange(row) {
  if (['is_active', 'is_archived', 'auto_disable_at_zero'].includes(row.field)) return '<span class="text-gray-400">—</span>';
  const isPrice = row.field === 'sell_price_iqd' || row.field === 'unit_price_iqd';
  const isUsd = row.field === 'sell_price_usd' || row.field === 'unit_price_usd';
  const f = (v) => (isUsd ? (v === null || v === '' ? '—' : `${esc(v)}$`) : isPrice ? `${amount(v)} د.ع` : esc(v ?? '—'));
  return `<span class="inline-flex items-center gap-1.5 whitespace-nowrap"><span class="text-gray-400 line-through">${f(row.old_value)}</span>
    <span class="text-gray-300">←</span><span class="font-semibold text-gray-800">${f(row.new_value)}</span></span>`;
}
const byName = (row) => esc(row.changed_by_name || row.changed_by_username || '—');

export async function renderChangeLog(box) {
  const st = { rows: [], total: 0 };
  const draw = () => {
    if (!st.rows.length) {
      box.innerHTML = `<div class="text-center py-12"><h3 class="text-lg font-medium text-gray-900 mb-2">لا توجد تغييرات بعد</h3>
        <p class="text-gray-500 mb-4">سيظهر هنا كل تفعيل/إلغاء تفعيل أو تغيير سعر أو تعبئة لأي منتج</p></div>`;
      return;
    }
    box.innerHTML = `<div class="flex flex-col md:h-full md:min-h-0">
      <div class="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <span class="text-sm text-gray-500">(${st.total} تغيير)</span>
        <button type="button" data-reload class="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700">${ic('refresh-cw', 'w-3.5 h-3.5')}تحديث</button>
      </div>
      <div class="md:flex-1 md:min-h-0 md:overflow-y-auto">
        <table class="hidden md:table w-full text-sm">
          <thead class="sticky top-0 bg-gray-50 text-gray-500 text-xs"><tr class="text-right">
            <th class="px-4 py-2 font-medium">التاريخ</th><th class="px-4 py-2 font-medium">المنتج</th><th class="px-4 py-2 font-medium">التغيير</th>
            <th class="px-4 py-2 font-medium">القيمة</th><th class="px-4 py-2 font-medium">بواسطة</th></tr></thead>
          <tbody>${st.rows.map((row) => {
    const m = changeMeta(row);
    return `<tr class="border-b border-gray-50 hover:bg-gray-50/60">
              <td class="px-4 py-2.5 text-gray-500 whitespace-nowrap">${formatDateTime(row.created_at)}</td>
              <td class="px-4 py-2.5"><div class="font-medium text-gray-800 truncate max-w-[260px]">${esc(row.product_name || '—')}</div>
                ${row.product_sku ? `<div class="text-xs text-gray-400">${esc(row.product_sku)}</div>` : ''}</td>
              <td class="px-4 py-2.5">${twBadge(m.label, m.variant)}</td>
              <td class="px-4 py-2.5">${valueChange(row)}</td>
              <td class="px-4 py-2.5 text-gray-600 whitespace-nowrap">${byName(row)}</td></tr>`;
  }).join('')}</tbody></table>
        <div class="md:hidden divide-y divide-gray-100">${st.rows.map((row) => {
    const m = changeMeta(row);
    return `<div class="p-3 flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">${twBadge(m.label, m.variant)}<span class="text-xs text-gray-400 whitespace-nowrap">${formatDateTime(row.created_at)}</span></div>
            <div class="font-medium text-gray-800 text-sm">${esc(row.product_name || '—')}${row.product_sku ? `<span class="text-xs text-gray-400 mr-1">(${esc(row.product_sku)})</span>` : ''}</div>
            <div class="flex items-center justify-between gap-2 text-sm">${valueChange(row)}<span class="text-xs text-gray-500">${byName(row)}</span></div></div>`;
  }).join('')}</div>
        ${st.rows.length < st.total ? `<div class="flex justify-center p-4"><button type="button" data-more
          class="px-4 py-2 text-sm border border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 disabled:opacity-60">تحميل المزيد</button></div>` : ''}
      </div></div>`;
    box.querySelector('[data-reload]').addEventListener('click', () => load(0, false));
    box.querySelector('[data-more]')?.addEventListener('click', (e) => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'جارٍ التحميل…'; load(st.rows.length, true); });
  };
  async function load(offset, append) {
    if (!append) box.innerHTML = `<div class="flex items-center justify-center py-12">${ic('loader-2', 'animate-spin text-primary-600 w-8 h-8')}</div>`;
    try {
      const d = await api.get(`/api/products/change-log${qs({ limit: PAGE_SIZE, offset })}`, { quiet: true });
      if (!box.isConnected) return;
      st.total = d.total || 0;
      st.rows = append ? [...st.rows, ...(d.rows || [])] : (d.rows || []);
    } catch (_) {
      toast('خطأ في جلب السجل', 'err');
    }
    if (box.isConnected) draw();
  }
  await load(0, false);
}
