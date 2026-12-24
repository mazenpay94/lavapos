// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويب «التسويات الموافق عليها» (أدمن حصراً): تسويات الكراتين والقطع مع «تراجع» مرة وحدة بتسوية معاكسة
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import { twConfirm } from '../tw.js';
import {
  esc, ic, card, emptyState, spinner, fmtNum, fmtShort,
} from './kit.js';

const DAY_OPTIONS = [
  { value: 3, label: '3 أيام' },
  { value: 7, label: 'أسبوع' },
  { value: 14, label: 'أسبوعين' },
  { value: 30, label: 'شهر' },
  { value: 90, label: '3 أشهر' },
];
const LIMIT = 1000;

// مصدر التسوية من ملاحظتها
function sourceOf(note) {
  const n = note || '';
  if (n.startsWith('ضبط على المعدود')) return { label: 'ضبط على المعدود', cls: 'bg-purple-100 text-purple-800' };
  if (n.startsWith('جرد')) return { label: 'جرد', cls: 'bg-purple-100 text-purple-800' };
  return { label: 'يدوية', cls: 'bg-gray-100 text-gray-700' };
}
const unitOf = (s) => (s.kind === 'piece' ? 'قطعة' : 'كارتون');
const qtyText = (s) => `${s.qty > 0 ? '+' : ''}${fmtNum(s.qty)} ${unitOf(s)}`;

export async function renderSettlements(S, box, reload = true) {
  const st = S.settle || (S.settle = { days: 14, rows: null, hideUndone: false });
  const q = (S.search || '').trim().toLowerCase();
  const shown = () => (st.rows || []).filter((r) => (!st.hideUndone || !r.undone_at)
    && (S.warehouseFilter === '' || Number(r.warehouse_id) === Number(S.warehouseFilter))
    && (!q || String(r.product_name || '').toLowerCase().includes(q) || String(r.note || '').toLowerCase().includes(q)));
  const paint = (loading) => {
    const list = shown();
    box.innerHTML = `<div class="space-y-4">${card(`<div class="flex gap-2 items-center flex-wrap"><span class="text-sm font-medium text-gray-700">الفترة:</span>
        ${DAY_OPTIONS.map((o) => `<button type="button" data-days="${o.value}" class="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${st.days === o.value ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}">${o.label}</button>`).join('')}
        <label class="flex items-center gap-1.5 text-sm text-gray-700 mr-2 cursor-pointer select-none"><input type="checkbox" data-hide ${st.hideUndone ? 'checked' : ''}> إخفاء المتراجع عنها</label>
        <div class="flex-1"></div><span class="text-sm text-gray-500">${list.length} تسوية</span>
        <button type="button" data-reload class="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100" title="تحديث">${ic('refresh-cw', `w-4 h-4 ${loading ? 'animate-spin' : ''}`)}</button></div>
      ${(st.rows || []).length >= LIMIT ? `<div class="text-xs text-amber-700 mt-2">يظهر أحدث ${LIMIT} تسوية بالفترة — قصّر الفترة أو ابحث بالمادة</div>` : ''}`, 'md', 'p-4')}
      ${card(loading && !st.rows ? `<div class="flex items-center justify-center py-12">${spinner('lg')}</div>` : !list.length ? emptyState('لا توجد تسويات')
    : `<div class="divide-y divide-gray-100">${list.map((r) => {
      const src = sourceOf(r.note);
      const undone = !!r.undone_at;
      return `<div class="px-4 py-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-4 ${undone ? 'bg-gray-50 opacity-70' : ''}">
          <div class="flex-1 min-w-0"><div class="flex items-center gap-2 flex-wrap"><span class="font-medium text-gray-900 ${undone ? 'line-through' : ''}">${esc(r.product_name || `#${r.product_id}`)}</span>
            <span class="text-[11px] px-2 py-0.5 rounded-full ${src.cls}">${src.label}</span><span class="text-xs text-gray-500">${esc(r.warehouse_name)}</span></div>
            ${r.note ? `<div class="text-xs text-gray-500 mt-0.5 break-words">${esc(r.note)}</div>` : ''}
            <div class="text-[11px] text-gray-400 mt-0.5" dir="ltr" style="text-align:right">${esc(fmtShort(r.created_at))}${r.created_by_name ? ` · ${esc(r.created_by_name)}` : ''}</div></div>
          <div class="flex items-center gap-3 md:gap-4 shrink-0"><div class="text-left"><div class="font-bold ${r.qty > 0 ? 'text-green-600' : 'text-red-600'}" dir="ltr">${esc(qtyText(r))}</div>
            ${r.value_iqd !== 0 && r.value_iqd != null ? `<div class="text-[11px] text-gray-400" dir="ltr">≈ ${fmtNum(r.value_iqd)} د.ع</div>` : ''}</div>
            ${undone ? `<div class="text-xs text-gray-500 text-center min-w-[110px]">↩️ متراجع عنها<div class="text-[11px] text-gray-400" dir="ltr">${esc(fmtShort(r.undone_at))}${r.undone_by_name ? ` · ${esc(r.undone_by_name)}` : ''}</div></div>`
    : `<button type="button" data-undo="${r.kind}-${r.id}" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50 min-w-[110px] justify-center" title="تسوية معاكسة بنفس الكمية — ترجع الرصيد مثل ما كان قبل هالتسوية">${ic('rotate-ccw', 'w-4 h-4')}تراجع</button>`}
          </div></div>`;
    }).join('')}</div>`, 'none')}</div>`;
    box.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => { st.days = Number(b.dataset.days); st.rows = null; load(); }));
    box.querySelector('[data-hide]').addEventListener('change', (e) => { st.hideUndone = e.target.checked; paint(false); });
    box.querySelector('[data-reload]').addEventListener('click', () => load());
    box.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', async () => {
      const [kind, id] = b.dataset.undo.split('-');
      const r = st.rows.find((x) => x.kind === kind && x.id === Number(id));
      const ok = await twConfirm(`«${r.product_name || 'المادة'}» بمخزن ${r.warehouse_name || ''}: التسوية كانت ${qtyText(r)} — التراجع ${-r.qty > 0 ? 'يرجّع' : 'يسحب'} ${fmtNum(Math.abs(r.qty))} ${unitOf(r)}. متأكد؟`, {
        variant: 'danger', title: 'تراجع عن التسوية', confirmText: 'تراجع', cancelText: 'إلغاء',
      });
      if (!ok) return;
      box.querySelectorAll('[data-undo]').forEach((x) => { x.disabled = true; });
      b.innerHTML = `${spinner('sm')}تراجع`;
      try {
        const d = await api.post(`/api/inventory/settlements/${kind}/${id}/undo`);
        const back = Number(d?.reversed_qty) || -r.qty;
        toast(`تم التراجع: ${back > 0 ? '+' : ''}${fmtNum(back)} ${unitOf(r)} «${r.product_name || 'المادة'}» بمخزن ${r.warehouse_name || ''}`, 'ok', 6000);
        await load();
        S.reloadBalances?.();
      } catch (_) { load(); }
    }));
  };
  async function load() {
    paint(true);
    try {
      st.rows = await api.get(`/api/inventory/settlements${qs({ days: st.days, limit: LIMIT })}`, { quiet: true });
    } catch (e) { toast(e.message || 'تعذّر جلب التسويات', 'err'); st.rows = st.rows || []; }
    if (S.tab === 'settlements') paint(false);
  }
  if (st.rows && !reload) paint(false); else await load();
}
