// © 2026 Lava Tools — MIT License (see LICENSE)
// عناصر صفحة المالية بنفس مكونات البرنامج الحالي (Card / Badge / Tabs / Select / Input / EmptyState / AmountInput)
import { esc, icon } from '../ui.js';
import { btn } from '../tw.js';

// أيقونات lucide غير الموجودة بـ icons.js (محلية لهذه الصفحة)
const LOCAL = {
  'arrow-left-right': '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  'arrow-up-down': '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  'minus-circle': '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  'arrow-down-circle': '<circle cx="12" cy="12" r="10"/><path d="M12 8v8"/><path d="m8 12 4 4 4-4"/>',
  'arrow-up-circle': '<circle cx="12" cy="12" r="10"/><path d="m16 12-4-4-4 4"/><path d="M12 16V8"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'check-circle': '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  'wand-2': '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72Z"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
};
// زر إرسال نموذج (btn بـtw.js يثبّت type="button" فلا يُرسل النموذج ولا يعمل Enter)
export const submitBtn = (v, s, inner, attrs = '', extra = '') => btn(v, s, inner, attrs, extra).replace('<button type="button"', '<button type="submit"');

export function ic(name, cls = 'w-4 h-4') {
  if (LOCAL[name]) return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LOCAL[name]}</svg>`;
  return icon(name, cls);
}

export const fmtN = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('en-US') : '0';
};
export function fmtAmount(amount, currency = 'IQD') {
  return `${new Intl.NumberFormat('en-US').format(Number(amount) || 0)}${currency === 'IQD' ? ' د.ع' : ' $'}`;
}
// تواريخ القاعدة محلية «YYYY-MM-DD HH:MM:SS»
export function toDate(s) {
  if (!s) return new Date(NaN);
  const t = String(s).replace(' ', 'T');
  return new Date(t.length <= 10 ? `${t}T00:00:00` : t);
}
export function fmtDT(s) {
  const d = toDate(s);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}
export function fmtShort(s) {
  const d = toDate(s);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
}
export function fmtD(s) {
  const d = toDate(s);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB');
}
export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const PADS = {
  none: '', sm: 'p-3', md: 'p-4', lg: 'p-6',
};
export function card(inner, cls = '', padding = 'md') {
  return `<div class="bg-white rounded-xl shadow-soft border border-gray-100 ${PADS[padding] ?? PADS.md} ${cls}">${inner}</div>`;
}

const BADGE = {
  new: 'bg-blue-100 text-blue-800',
  delayed: 'bg-amber-100 text-amber-800',
  sent: 'bg-purple-100 text-purple-800',
  arrived: 'bg-emerald-100 text-emerald-800',
  cancelled: 'bg-red-100 text-red-800',
  default: 'bg-gray-100 text-gray-800',
  secondary: 'bg-gray-100 text-gray-800',
  success: 'bg-emerald-100 text-emerald-800',
  warning: 'bg-amber-100 text-amber-800',
  danger: 'bg-red-100 text-red-800',
};
export function badge(text, variant = 'default', size = 'md') {
  const s = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs';
  return `<span class="inline-flex items-center font-medium rounded-full ${BADGE[variant] || BADGE.default} ${s}">${text}</span>`;
}

export function tabs(list, active) {
  return `<div class="border-b border-gray-200 w-full overflow-x-auto scrollbar-hide"><nav class="-mb-px flex gap-2 md:gap-4 min-w-max px-1 pb-1" aria-label="Tabs">
    ${list.map((t) => `<button type="button" data-tab="${t.id}" class="py-2.5 md:py-3 px-1 text-xs md:text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${t.id === active
    ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}">${esc(t.label)}</button>`).join('')}
  </nav></div>`;
}

export function emptyState(title, desc = '') {
  return `<div class="text-center py-12"><h3 class="text-lg font-medium text-gray-900 mb-2">${esc(title)}</h3>${desc ? `<p class="text-gray-500 mb-4">${esc(desc)}</p>` : ''}</div>`;
}

export function spinner(size = 'md', cls = '') {
  const s = { sm: 'w-4 h-4', md: 'w-6 h-6', lg: 'w-8 h-8' }[size] || 'w-6 h-6';
  return icon('loader-2', `animate-spin text-primary-600 ${s} ${cls}`);
}

export const labelCls = 'block text-sm font-medium text-gray-700 mb-1';
const fieldCls = 'w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:border-transparent placeholder:text-gray-400 transition-all duration-200 border-gray-300 focus:ring-primary-500';

// Select بنفس شكل البرنامج الحالي
export function selectField(label, attrs, options, value = '') {
  return `<div class="w-full">${label ? `<label class="${labelCls}">${esc(label)}</label>` : ''}
    <div class="relative"><select ${attrs} class="w-full px-3 py-2 border rounded-lg appearance-none focus:outline-none focus:ring-2 focus:border-transparent transition-all duration-200 bg-white border-gray-300 focus:ring-primary-500">
      ${options.map((o) => `<option value="${esc(String(o.value))}" ${String(o.value) === String(value ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
    </select><div class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">${icon('chevron-down', 'w-5 h-5 text-gray-400')}</div></div></div>`;
}
export function inputField(label, attrs, cls = '') {
  return `<div class="w-full">${label ? `<label class="${labelCls}">${esc(label)}</label>` : ''}<div class="relative"><input ${attrs} class="${fieldCls} ${cls}"></div></div>`;
}

// ===== حقل مبلغ بفواصل حيّة (مثل AmountInput) =====
function groupThousands(str) {
  if (!str) return '';
  const neg = str.trim().startsWith('-');
  const body = str.replace(/-/g, '').replace(/,/g, '');
  const dot = body.indexOf('.');
  const intPart = (dot >= 0 ? body.slice(0, dot) : body).replace(/\D/g, '');
  const decPart = dot >= 0 ? body.slice(dot + 1).replace(/\D/g, '') : null;
  return (neg ? '-' : '') + intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (decPart !== null ? `.${decPart}` : '');
}
function caretAfterDigits(formatted, digits) {
  if (digits <= 0) return formatted.startsWith('-') ? Math.min(1, formatted.length) : 0;
  let count = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (formatted[i] >= '0' && formatted[i] <= '9') {
      count += 1;
      if (count === digits) return i + 1;
    }
  }
  return formatted.length;
}
export const parseNum = (s) => {
  const n = parseFloat(String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/،/g, ',').replace(/,/g, ''));
  return Number.isNaN(n) ? 0 : n;
};
export const fmtInput = (n) => (n || n === 0 ? (Number(n) ? Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 }) : '') : '');
// يربط حقل نص بإدخال مبلغ مجمّع بالآلاف مع إبقاء المؤشر مكانه
export function bindGrouped(input, onChange) {
  input.addEventListener('input', () => {
    const caret = input.selectionStart ?? input.value.length;
    const digitsBefore = input.value.slice(0, caret).replace(/\D/g, '').length;
    const g = groupThousands(input.value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/،/g, ','));
    input.value = g;
    const pos = caretAfterDigits(g, digitsBefore);
    requestAnimationFrame(() => { try { input.setSelectionRange(pos, pos); } catch (_) { /* تبدّل الحقل */ } });
    if (onChange) onChange(parseNum(g));
  });
}
export function amountInput(attrs, currency = 'IQD', value = 0, placeholder = '0') {
  return `<div class="flex border border-gray-300 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-primary-500 focus-within:border-primary-500">
    <span class="inline-flex items-center px-3 py-2 bg-gray-100 text-gray-600 text-sm font-medium border-l border-gray-300" data-cur-label>${currency === 'IQD' ? 'د.ع' : '$'}</span>
    <input type="text" inputmode="decimal" ${attrs} value="${value ? esc(fmtInput(value)) : ''}" class="flex-1 px-3 py-2 border-0 focus:ring-0 focus:outline-none text-left" placeholder="${esc(placeholder)}" dir="ltr">
  </div>`;
}

// مفتاح العملة (دينار عراقي / دولار أمريكي)
export function currencyToggle(value = 'IQD') {
  const b = (v, l) => `<button type="button" data-curr="${v}" class="flex-1 py-2 text-sm font-medium rounded-md transition-colors ${value === v ? 'bg-white shadow text-primary-600' : 'text-gray-500 hover:text-gray-700'}">${l}</button>`;
  return `<div><label class="block text-sm font-medium text-gray-700 mb-2">العملة</label><div class="flex bg-gray-100 p-1 rounded-lg">${b('IQD', 'دينار عراقي')}${b('USD', 'دولار أمريكي')}</div></div>`;
}
export function bindCurrencyToggle(root, onChange) {
  root.querySelectorAll('[data-curr]').forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll('[data-curr]').forEach((x) => {
      const on = x === b;
      x.classList.toggle('bg-white', on); x.classList.toggle('shadow', on); x.classList.toggle('text-primary-600', on);
      x.classList.toggle('text-gray-500', !on); x.classList.toggle('hover:text-gray-700', !on);
    });
    root.querySelectorAll('[data-cur-label]').forEach((s) => { s.textContent = b.dataset.curr === 'IQD' ? 'د.ع' : '$'; });
    onChange(b.dataset.curr);
  }));
}

// شريط الصفحات (PaginationBar)
export function paginationBar(page, total, pageSize) {
  const pages = Math.ceil(total / pageSize);
  if (pages <= 1) return '';
  const dis = (c) => (c ? 'disabled' : '');
  return `<div class="flex items-center justify-between px-4 py-3 border-t border-gray-200 bg-gray-50" data-pager>
    <span class="text-sm text-gray-500">${fmtN(total)} سجل — صفحة ${page} / ${pages}</span>
    <div class="flex items-center gap-2">
      <button type="button" data-pg="1" ${dis(page === 1)} class="px-2 py-1 text-xs rounded border border-gray-300 disabled:opacity-40 hover:bg-gray-100">«</button>
      <button type="button" data-pg="${page - 1}" ${dis(page === 1)} class="px-3 py-1 text-sm rounded border border-gray-300 disabled:opacity-40 hover:bg-gray-100">السابق</button>
      <button type="button" data-pg="${page + 1}" ${dis(page >= pages)} class="px-3 py-1 text-sm rounded border border-gray-300 disabled:opacity-40 hover:bg-gray-100">التالي</button>
      <button type="button" data-pg="${pages}" ${dis(page >= pages)} class="px-2 py-1 text-xs rounded border border-gray-300 disabled:opacity-40 hover:bg-gray-100">»</button>
    </div></div>`;
}
export function bindPager(root, onPage) {
  root.querySelectorAll('[data-pager] [data-pg]').forEach((b) => b.addEventListener('click', () => onPage(Number(b.dataset.pg))));
}

// أنواع الحركات وألوانها (RECORD_TYPE_LABELS) + أنواعنا الإضافية
export const RECORD_TYPES = {
  DEPOSIT: { label: 'إيداع', color: 'bg-green-100 text-green-800' },
  WITHDRAW: { label: 'سحب', color: 'bg-red-100 text-red-800' },
  SUPPLIER_PAYMENT: { label: 'تسديد تاجر', color: 'bg-blue-100 text-blue-800' },
  EXPENSE: { label: 'مصاريف', color: 'bg-orange-100 text-orange-800' },
  ADVANCE: { label: 'عربون', color: 'bg-purple-100 text-purple-800' },
  ADVANCE_PAYMENT: { label: 'عربون', color: 'bg-purple-100 text-purple-800' },
  TRANSFER_IN: { label: 'تحويل صندوق', color: 'bg-indigo-100 text-indigo-800' },
  TRANSFER_OUT: { label: 'تحويل صندوق', color: 'bg-indigo-100 text-indigo-800' },
  CASH_TRANSFER: { label: 'تحويل صندوق', color: 'bg-indigo-100 text-indigo-800' },
  EXCHANGE: { label: 'صرف عملات', color: 'bg-cyan-100 text-cyan-800' },
  CURRENCY_EXCHANGE: { label: 'صرف عملات', color: 'bg-cyan-100 text-cyan-800' },
  SALE_RECEIPT: { label: 'تسديد زبون', color: 'bg-emerald-100 text-emerald-800' },
  REFUND: { label: 'فرق فاتورة', color: 'bg-red-100 text-red-800' },
  OPENING: { label: 'رصيد افتتاحي', color: 'bg-gray-100 text-gray-800' },
  WAIVER: { label: 'سماح', color: 'bg-pink-100 text-pink-800' },
};
export function typeInfo(t) {
  return RECORD_TYPES[t] || { label: t, color: 'bg-gray-100 text-gray-800' };
}

export const EXPENSE_CATEGORIES = [
  { value: 'RENT', label: '🏠 إيجار' },
  { value: 'WORKERS', label: '👷 عمال' },
  { value: 'ADS', label: '📢 إعلان' },
  { value: 'TRANSPORT', label: '🚚 نقليات' },
  { value: 'REMITTANCE', label: '💸 حوالة' },
  { value: 'OTHER', label: '📦 أخرى' },
];

// اختيار الصندوق الافتراضي (الرئيسي)
export function mainBox(accounts) {
  return accounts.find((a) => a.active && (a.is_default || String(a.name).includes('رئيسي'))) || accounts.find((a) => a.active) || accounts[0] || null;
}
