// © 2026 Lava Tools — MIT License (see LICENSE)
// أدوات صفحة المنتجات (مثل ProductRow بالبرنامج الحالي): الأيقونات الناقصة، الشارة، التنسيق، النسخ،
// وحسابات الصف الموحّدة (الكلفة الحية والربح وسعر القطعة، وحالة الراكد)
import { esc, icon as baseIcon } from '../ui.js';

// أيقونات lucide غير الموجودة بـicons.js المشترك
const EXTRA = {
  'trending-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  'archive-restore': '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h2"/><path d="M20 8v11a2 2 0 0 1-2 2h-2"/><path d="m9 15 3-3 3 3"/><path d="M12 12v9"/>',
  'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'package-2': '<path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z"/><path d="m3 9 2.45-4.9A2 2 0 0 1 7.24 3h9.52a2 2 0 0 1 1.8 1.1L21 9"/><path d="M12 3v6"/>',
};
export function ic(name, cls = 'w-4 h-4') {
  if (EXTRA[name]) return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${EXTRA[name]}</svg>`;
  return baseIcon(name, cls);
}

// Badge بنفس ألوان البرنامج الحالي (الحجم md)
const BADGE = {
  success: 'bg-emerald-100 text-emerald-800',
  danger: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-800',
  default: 'bg-gray-100 text-gray-800',
};
export const twBadge = (text, v = 'default') => `<span class="inline-flex items-center font-medium rounded-full ${BADGE[v] || BADGE.default} px-2.5 py-1 text-xs">${text}</span>`;

export const fmtAmount = (n) => new Intl.NumberFormat('en-US').format(Number(n) || 0);
export const parseDate = (s) => new Date(String(s || '').replace(' ', 'T'));
// الشهر رقماً لا اسماً (المالك 11-15)
export function formatDate(s) {
  if (!s) return '-';
  const d = parseDate(s);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit' });
}
export function formatDateTime(s) {
  if (!s) return '—';
  const d = parseDate(s);
  if (Number.isNaN(d.getTime())) return '—';
  const date = d.toLocaleDateString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${date} · ${time}`;
}

export const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// النسخ للحافظة (مع بديل للشبكة المحلية حيث clipboard غير متاح)
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch (_) { /* البديل أدناه */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) { return false; }
}

// نص المنتج: الاسم والكود، القطعة، التعبئة، الكارتون (بالألف)
export function productText(name, sku, cartonPrice, packSize, piecePrice) {
  const pack = Number(packSize) || 1;
  const carton = Number(cartonPrice) || 0;
  const unit = Number(piecePrice) || Math.round(carton / pack);
  let cartonText;
  if (carton >= 1000) {
    const th = carton / 1000;
    cartonText = th % 1 === 0 ? `${Math.round(th)} ألف` : `${th.toFixed(1)} ألف`;
  } else cartonText = `${carton} دينار`;
  return `${oneLine(name)} ${oneLine(sku)}\nالقطعة ${unit.toLocaleString('en-US')} دينار\nالتعبئة ${pack.toLocaleString('en-US')} عدد\nالكارتون ${cartonText}`;
}

// قالب أعمدة موحَّد بين رأس الجدول والصفوف (نفس البرنامج الحالي)
export const PRODUCTS_GRID_COLS = '72px minmax(210px,2fr) minmax(120px,1fr) 106px 100px 96px 120px 106px 86px 110px 156px';

// الرصيد المعروض = الكراتين + الوارد بالطريق
export const shownStock = (p) => (Number(p.stock_balance) || 0) + (Number(p.pending_audit_qty) || 0);

/** عتبة الركود بالأيام: رصيد صفر بلا أي بيع خلالها يُعتبر «راكد» (يُلوَّن أحمر). */
export const STAGNANT_DAYS = 7;
export function getSalesActivity(p) {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const hasData = !!p && Object.prototype.hasOwnProperty.call(p, 'last_sold_at');
  const lastSold = p.last_sold_at ? parseDate(p.last_sold_at).getTime() : null;
  const created = p.created_at ? parseDate(p.created_at).getTime() : null;
  const activated = p.last_activation_at ? parseDate(p.last_activation_at).getTime() : null;
  const soldRecently = lastSold != null && now - lastSold < STAGNANT_DAYS * DAY;
  // مرساة التوفّر = الأحدث بين الإنشاء وآخر تفعيل (كل تفعيل يمنح أسبوع مهلة جديد)
  const availableSince = Math.max(created ?? 0, activated ?? 0) || null;
  const isNew = availableSince != null && now - availableSince < STAGNANT_DAYS * DAY;
  const daysSinceSold = lastSold != null ? Math.floor((now - lastSold) / DAY) : null;
  const stockZero = shownStock(p) <= 0;
  const hasCartonStock = !!Number(p.has_carton_stock);
  const hasPieces = (Number(p.open_pieces) || 0) > 0;
  const isStagnant = hasData && stockZero && !hasCartonStock && !hasPieces && !soldRecently && !isNew;
  return {
    isStagnant, soldRecently, isNew, daysSinceSold, stockZero,
  };
}
export function stagnantTitle(daysSinceSold) {
  return daysSinceSold == null
    ? 'رصيد صفر ولم يُبع مطلقاً — مرشّح للإطفاء'
    : `رصيد صفر وآخر بيع قبل ${daysSinceSold} يوم — لا حركة بيع منذ أكثر من أسبوع`;
}

/** الكلفة الحية والربح ونسبته وسعر القطعة — مصدر واحد للصف والبطاقة */
export function getProductDerived(p) {
  const liveCost = Number(p.cost_iqd_live ?? p.cost_iqd ?? 0);
  const profit = Number(p.sell_price_iqd) - liveCost;
  const profitPercent = liveCost > 0 ? ((profit / liveCost) * 100).toFixed(0) : 0;
  const pack = Number(p.pack_size) || 0;
  const unitSellPrice = Number(p.unit_price_iqd) || (pack > 0 ? Math.round(Number(p.sell_price_iqd) / pack) : 0);
  return {
    liveCost, profit, profitPercent, unitSellPrice,
  };
}

// مفتاح «إطفاء تلقائي عند نفاد المخزون» (أحمر = مفعّل)
export function autoDisableSwitch(p, disabled = false) {
  const on = !!p.auto_disable_at_zero;
  return `<button type="button" role="switch" dir="ltr" aria-checked="${on}" data-act="auto" data-id="${p.id}" ${disabled ? 'disabled' : ''}
    title="${on ? 'الإطفاء التلقائي عند نفاد المخزون: مفعّل — اضغط للإلغاء' : 'الإطفاء التلقائي عند نفاد المخزون: متوقف — اضغط للتفعيل'}"
    class="relative inline-flex h-5 w-9 items-center rounded-full px-0.5 transition-colors flex-shrink-0 ${on ? 'bg-red-500 justify-end' : 'bg-gray-300 justify-start'} ${disabled ? 'opacity-60 cursor-not-allowed' : ''}">
    <span class="h-4 w-4 rounded-full bg-white shadow-sm"></span></button>`;
}

export const supplierLabel = (suppliers, id) => {
  const s = suppliers.find((x) => String(x.id) === String(id));
  if (s) return `${s.code ? `[${s.code}] ` : ''}${s.name}`;
  return id ? `مورد #${id}` : '-';
};

export { esc };
