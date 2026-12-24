// © 2026 Lava Tools — MIT License (see LICENSE)
// عناصر صفحة المخزون بنفس مكونات البرنامج الحالي (Card / Badge / Tabs / Select / SearchInput / EmptyState / Spinner)
import { esc, icon, toast } from '../ui.js';

export { esc };

// أيقونات lucide غير الموجودة بـ icons.js (محلية لهذه الصفحة)
const LOCAL = {
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'arrow-left-right': '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
};
export function ic(name, cls = 'w-4 h-4') {
  if (LOCAL[name]) return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LOCAL[name]}</svg>`;
  return icon(name, cls);
}

const BADGE = {
  default: 'bg-gray-100 text-gray-800',
  success: 'bg-emerald-100 text-emerald-800',
  warning: 'bg-amber-100 text-amber-800',
  danger: 'bg-red-100 text-red-800',
};
// inner = HTML جاهز (النص يُهرَّب قبل التمرير)
export const badge = (inner, variant = 'default') => `<span class="inline-flex items-center font-medium rounded-full ${BADGE[variant] || BADGE.default} px-2.5 py-1 text-xs">${inner}</span>`;

const PADS = {
  none: '', sm: 'p-3', md: 'p-4', lg: 'p-6',
};
export const card = (inner, padding = 'md', cls = '') => `<div class="bg-white rounded-xl shadow-soft border border-gray-100 ${PADS[padding] ?? PADS.md} ${cls}">${inner}</div>`;

export function tabs(list, active, attr = 'data-tab') {
  return `<div class="border-b border-gray-200 w-full overflow-x-auto scrollbar-hide"><nav class="-mb-px flex gap-2 md:gap-4 min-w-max px-1 pb-1" aria-label="Tabs">
    ${list.map((t) => `<button type="button" ${attr}="${t.id}" class="py-2.5 md:py-3 px-1 text-xs md:text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${t.id === active
    ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}">${esc(t.label)}${t.count !== undefined ? `<span class="mr-2 px-2 py-0.5 text-xs rounded-full ${t.id === active ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-600'}">${esc(t.count)}</span>` : ''}</button>`).join('')}
  </nav></div>`;
}

export const emptyState = (title) => `<div class="text-center py-12"><h3 class="text-lg font-medium text-gray-900 mb-2">${esc(title)}</h3></div>`;

export function spinner(size = 'md', cls = '') {
  const s = { sm: 'w-4 h-4', md: 'w-6 h-6', lg: 'w-8 h-8' }[size] || 'w-6 h-6';
  return icon('loader-2', `animate-spin text-primary-600 ${s} ${cls}`);
}

export function selectField({
  label = '', attrs = '', options = [], value = '',
}) {
  return `<div class="w-full">${label ? `<label class="block text-sm font-medium text-gray-700 mb-1">${esc(label)}</label>` : ''}
    <div class="relative"><select ${attrs} class="w-full px-3 py-2 border rounded-lg appearance-none focus:outline-none focus:ring-2 focus:border-transparent transition-all duration-200 bg-white border-gray-300 focus:ring-primary-500">
      ${options.map((o) => `<option value="${esc(String(o.value))}" ${String(o.value) === String(value ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
    </select><div class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">${icon('chevron-down', 'w-5 h-5 text-gray-400')}</div></div></div>`;
}

// SearchInput: أيقونة البحث يميناً وزر المسح يساراً (يظهر مع وجود نص)
export function searchInput({ value = '', placeholder = '', attrs = '' }) {
  return `<div class="relative"><div class="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">${icon('search', 'w-5 h-5 text-gray-400')}</div>
    <input type="text" ${attrs} value="${esc(value)}" placeholder="${esc(placeholder)}" class="w-full pl-10 pr-10 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent placeholder:text-gray-400 transition-all duration-200">
    <button type="button" data-sclear class="absolute inset-y-0 left-0 pl-3 flex items-center ${value ? '' : 'hidden'}">${icon('x', 'w-5 h-5 text-gray-400 hover:text-gray-600')}</button></div>`;
}

export const fmtNum = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('en-US') : '0';
};
// الكمية: صحيحة كما هي، والكسر بمرتبتين
export const qtyStr = (n) => (Number(n) % 1 === 0 ? String(Number(n)) : Number(n).toFixed(2));

// تواريخ القاعدة محلية «YYYY-MM-DD HH:MM:SS»
export function toDate(s) {
  if (!s) return new Date(NaN);
  const t = String(s).replace(' ', 'T');
  return new Date(t.length <= 10 ? `${t}T00:00:00` : t);
}
const valid = (d) => !Number.isNaN(d.getTime());
// formatDate بالبرنامج الحالي: تاريخ + ساعة
export const fmtDateTime = (s) => {
  const d = toDate(s);
  return valid(d) ? d.toLocaleDateString('en-GB', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }) : '';
};
export const fmtFull = (s) => { const d = toDate(s); return valid(d) ? d.toLocaleString('en-GB') : ''; };
export const fmtDay = (s) => { const d = toDate(s); return valid(d) ? d.toLocaleDateString('en-GB') : ''; };
export const fmtTime = (s) => { const d = toDate(s); return valid(d) ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; };
export const fmtShort = (s) => {
  const d = toDate(s);
  return valid(d) ? d.toLocaleString('en-GB', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }) : '';
};
export function todayISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const digits = (s) => String(s ?? '').replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/\D/g, '');

// نوع الحركة (getMovementLabel) — أنواع هذا البرنامج بتسميات وألوان البرنامج الحالي
const MOVES = {
  SALE: ['بيع', 'danger'],
  POS: ['بيع (نقطة بيع)', 'danger'],
  PURCHASE: ['شراء', 'success'],
  ADJ_IN: ['تسوية', 'warning'],
  ADJ_OUT: ['تسوية', 'warning'],
  CANCEL: ['إلغاء', 'success'],
  OPEN: ['فك كارتون', 'danger'],
  CLOSE: ['إغلاق كارتون', 'success'],
  TRANSFER_IN: ['نقل وارد', 'success'],
  TRANSFER_OUT: ['نقل صادر', 'danger'],
  OPENING: ['رصيد افتتاحي', 'default'],
  DAMAGE: ['تالف', 'danger'],
};
export function movementLabel(type) {
  const m = MOVES[type];
  return m ? { label: m[0], variant: m[1] } : { label: type, variant: 'default' };
}

export function receiptStatusBadge(status) {
  if (status === 'RECEIVED') return badge(`${ic('check-circle', 'w-3 h-3 ml-1')} مستلمة`, 'success');
  if (status === 'PARTIAL') return badge(`${ic('clock', 'w-3 h-3 ml-1')} جزئي`, 'warning');
  return badge(`${ic('alert-circle', 'w-3 h-3 ml-1')} لم تستلم`, 'danger');
}

// نافذة طباعة مستقلة
export function printWindow(html) {
  const w = window.open('', '_blank');
  if (!w) { toast('يرجى السماح بالنوافذ المنبثقة', 'err'); return null; }
  w.document.open();
  w.document.write(html);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (_) { /* ignore */ } }, 250);
  return w;
}

// شريط الصفحات (السابق / صفحة س من ص / التالي)
export function pagerBar(page, total, per, attr) {
  if (total <= per) return '';
  const pages = Math.ceil(total / per);
  return `<div class="flex items-center justify-between p-4 border-t border-gray-200">
    <button type="button" ${attr}="${page - 1}" ${page === 0 ? 'disabled' : ''} class="inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 focus:ring-primary-500 px-3 py-1.5 text-sm">السابق</button>
    <span class="text-sm text-gray-600">صفحة ${page + 1} من ${pages}</span>
    <button type="button" ${attr}="${page + 1}" ${(page + 1) * per >= total ? 'disabled' : ''} class="inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 focus:ring-primary-500 px-3 py-1.5 text-sm">التالي</button>
  </div>`;
}
