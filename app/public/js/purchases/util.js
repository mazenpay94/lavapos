// © 2026 Lava Tools — MIT License (see LICENSE)
// أدوات مشتركة لصفحات المشتريات (بنفس عناصر البرنامج الحالي: Card / Badge / Tabs / EmptyState …)
import { api } from '../api.js';
import { esc, icon, toast } from '../ui.js';
import { ICONS } from '../icons.js';

// أيقونات lucide غير الموجودة بالمجموعة العامة
const LOCAL = {
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  'dollar-sign': '<line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  'arrow-down': '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  'arrow-up-circle': '<circle cx="12" cy="12" r="10"/><path d="m16 12-4-4-4 4"/><path d="M12 16V8"/>',
  'arrow-down-circle': '<circle cx="12" cy="12" r="10"/><path d="M12 8v8"/><path d="m8 12 4 4 4-4"/>',
};
export function ic(name, cls = 'w-4 h-4') {
  if (ICONS[name]) return icon(name, cls);
  return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${LOCAL[name] || ''}</svg>`;
}

// formatAmount بالبرنامج الحالي
export function money(amount, currency = 'IQD') {
  const n = Number(amount);
  if (amount === null || amount === undefined || Number.isNaN(n)) return '-';
  const f = new Intl.NumberFormat('en-US').format(n);
  return currency === 'IQD' ? `${f} د.ع` : `$ ${f}`;
}
export const nfmt = (n) => Number(n || 0).toLocaleString('en-US');
export const ltr = (s) => `<span style="direction:ltr;display:inline-block">${s}</span>`;
const asDate = (s) => new Date(String(s || '').replace(' ', 'T'));
export const dateEN = (s) => (s ? asDate(s).toLocaleDateString('en-GB') : '-');
export const timeEN = (s, sec = false) => (s ? asDate(s).toLocaleTimeString('en-GB', sec ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' }) : '');
export const todayISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const BADGE = {
  default: 'bg-gray-100 text-gray-800',
  success: 'bg-emerald-100 text-emerald-800',
  warning: 'bg-amber-100 text-amber-800',
  danger: 'bg-red-100 text-red-800',
};
export const badge = (text, variant = 'default', extra = '') => `<span class="inline-flex items-center font-medium rounded-full ${BADGE[variant] || BADGE.default} px-2.5 py-1 text-xs ${extra}">${esc(text)}</span>`;
export const card = (inner, padding = 'md', extra = '') => `<div class="bg-white rounded-xl shadow-soft border border-gray-100 ${{
  none: '', sm: 'p-3', md: 'p-4', lg: 'p-6',
}[padding] || 'p-4'} ${extra}">${inner}</div>`;
export const empty = (title) => `<div class="text-center py-12"><h3 class="text-lg font-medium text-gray-900 mb-2">${esc(title)}</h3></div>`;
export const spinner = (size = 'lg') => `<div class="flex items-center justify-center py-12">${icon('loader-2', `animate-spin text-primary-600 ${size === 'lg' ? 'w-8 h-8' : 'w-6 h-6'}`)}</div>`;
export function tabsHtml(tabs, active, attr = 'data-ptab') {
  return `<div class="border-b border-gray-200 w-full overflow-x-auto scrollbar-hide"><nav class="-mb-px flex gap-2 md:gap-4 min-w-max px-1 pb-1" aria-label="Tabs">
    ${tabs.map((t) => `<button type="button" ${attr}="${t.id}" class="py-2.5 md:py-3 px-1 text-xs md:text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${t.id === active
    ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}">${esc(t.label)}</button>`).join('')}
  </nav></div>`;
}

// حقل رقم بكسور يحتفظ بالنص المكتوب (DecimalInput بالبرنامج الحالي)
export function decVal(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 10000) / 10000);
}
export const digitsOnly = (s) => Number(String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d]/g, '')) || 0;

// كاش بيانات الصفحة
export const store = {
  suppliers: [], balances: new Map(), boxes: [], warehouses: [], products: null, rate: 1500,
};
export async function loadSuppliers() {
  const [s, b] = await Promise.all([api.get('/api/suppliers'), api.get('/api/purchases/balances')]);
  store.suppliers = s.rows.map((x) => ({ ...x, supplier_code: x.code, auto_discount_percent: x.auto_discount_pct, default_account_id: x.default_box_id }));
  store.balances = new Map(b.rows.map((x) => [x.supplier_id, x]));
  return store.suppliers;
}
export const balanceOf = (sid) => store.balances.get(Number(sid)) || { balance_iqd: 0, balance_usd: 0 };
export async function loadBoxes() { store.boxes = (await api.get('/api/purchases/boxes')).rows; return store.boxes; }
export async function loadWarehouses() { store.warehouses = (await api.get('/api/warehouses')).rows.filter((w) => w.active !== 0); return store.warehouses; }
export async function loadProducts(force) {
  if (!store.products || force) store.products = (await api.get('/api/purchases/products')).rows;
  return store.products;
}
export async function loadRate() {
  try {
    const s = (await api.get('/api/settings', { quiet: true })).settings;
    store.rate = Number(s.usd_rate) || 1500;
  } catch (_) { /* يبقى الأخير */ }
  return store.rate;
}
export const mainWarehouse = () => store.warehouses.find((w) => w.is_default) || store.warehouses[0] || null;

// النقص = سالب الرئيسي + سالب الثانوي غير المغطّى بفائض الرئيسي، ناقص المشترى بالطريق
export function computeShortage(p) {
  const total = Number(p.stock_balance) || 0;
  const hasMain = p.main_stock_balance !== undefined && p.main_stock_balance !== null;
  const main = hasMain ? Number(p.main_stock_balance) || 0 : total;
  const sec = hasMain ? total - main : 0;
  const pending = Number(p.pending_audit_qty) || 0;
  const mainShort = Math.abs(Math.min(0, main));
  const secShort = Math.max(0, Math.abs(Math.min(0, sec)) - Math.max(0, main));
  return {
    deficit: Math.max(0, mainShort + secShort - pending), mainNeg: main < 0, secNeg: secShort > 0, pending,
  };
}

// نسخ نص للحافظة (يعمل على http المحلي أيضاً)
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch (_) { /* نجرّب الطريقة القديمة */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
  ta.remove();
  return ok;
}
export async function writeClip(text, okMsg) {
  if (await copyText(text)) toast(okMsg, 'ok'); else toast('فشل النسخ', 'err');
}

// نافذة طباعة مستقلة
export function printHtml(html) {
  const w = window.open('', '_blank');
  if (!w) { toast('يرجى السماح بالنوافذ المنبثقة', 'err'); return null; }
  w.document.open();
  w.document.write(html);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (_) { /* ignore */ } }, 250);
  return w;
}

// قائمة منسدلة للبحث عن مورد (مثل البرنامج الحالي)
export function supplierMatches(term, limit = 15) {
  const t = String(term || '').toLowerCase();
  return store.suppliers.filter((s) => !t || s.name.toLowerCase().includes(t) || String(s.supplier_code || '').toLowerCase().includes(t)).slice(0, limit);
}
