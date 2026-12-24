// © 2026 Lava Tools — MIT License (see LICENSE)
// عناصر مشتركة بين الصفحات: منتقي المادة، الزبون بالهاتف، المحافظة
import { api, qs } from './api.js';
import {
  esc, fmt, h, autocomplete,
} from './ui.js';

let provincesCache = null;
export async function provinces() {
  if (!provincesCache) provincesCache = (await api.get('/api/shop/provinces')).provinces;
  return provincesCache;
}
// منتقي المادة: يرجع المادة المختارة
export function bindProductInput(input, onPick, { showStock = true } = {}) {
  autocomplete(input, async (q) => {
    const { rows } = await api.get(`/api/products/search${qs({ q })}`, { quiet: true });
    return rows.map((p) => ({
      label: `${p.name}`,
      sub: `${p.sku}${showStock ? ` · رصيد ${p.stock_cartons}${p.stock_loose ? `+${p.stock_loose}ق` : ''}` : ''} · ${fmt(p.sell_price_iqd)}${p.is_active ? '' : ' · متوقف'}`,
      value: p,
    }));
  }, (it) => onPick(it.value), { minLen: 1, delay: 150 });
}

// خانة محافظة قابلة للبحث: تفلتر أثناء الكتابة (أ/إ/آ=ا، ة=ه، ى=ي)، الأسهم وEnter والماوس للاختيار،
// تعرض كل المحافظات عند الفتح، ولا تقبل إلا قيمة من القائمة. بعد الاختيار يُطلق «change» على الخانة.
const pnorm = (s) => String(s || '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
// كل محافظة تُعرف بأسمائها الدارجة ومدنها أيضاً (الموصل ⇐ نينوى، الكوت ⇐ واسط…)
const PALIAS = {
  بغداد: ['baghdad', 'الكرخ', 'الرصافة'], البصرة: ['basra', 'الزبير', 'القرنة'], نينوى: ['الموصل', 'موصل', 'mosul', 'nineveh', 'تلعفر', 'سنجار'],
  أربيل: ['هولير', 'erbil'], السليمانية: ['سليماني', 'sulaymaniyah'], دهوك: ['duhok', 'زاخو'], حلبجة: ['halabja'], كركوك: ['kirkuk', 'الحويجة'],
  الأنبار: ['انبار', 'الرمادي', 'رمادي', 'الفلوجة', 'فلوجة', 'هيت', 'القائم', 'anbar'], ديالى: ['ديالي', 'بعقوبة', 'خانقين', 'diyala'],
  'صلاح الدين': ['تكريت', 'سامراء', 'بيجي', 'الدجيل', 'tikrit'], بابل: ['الحلة', 'حلة', 'المسيب', 'babylon'], كربلاء: ['karbala'], النجف: ['الكوفة', 'najaf'],
  القادسية: ['الديوانية', 'ديوانية', 'قادسية'], واسط: ['الكوت', 'كوت', 'الصويرة', 'wasit'], ميسان: ['العمارة', 'عمارة', 'maysan'],
  'ذي قار': ['الناصرية', 'ناصرية', 'ذيقار', 'الشطرة'], المثنى: ['السماوة', 'سماوة', 'الرميثة'],
};
const pkey = (s) => pnorm(s).toLowerCase().replace(/^محافظه /, '');
const pnames = (p) => [p, ...(PALIAS[p] || [])].map(pkey);
// اسم المحافظة من أي كتابة، أو فراغ إن لم تُعرف
export function resolveProvince(text, list = provincesCache || []) {
  const n = pkey(text);
  if (!n) return '';
  const exact = list.find((p) => pnames(p).includes(n));
  if (exact) return exact;
  const part = list.filter((p) => pnames(p).some((x) => x.includes(n)));
  return part.length === 1 ? part[0] : '';
}
export function bindProvinceInput(input, { onPick, up } = {}) {
  let all = [];
  let items = [];
  let hi = -1;
  let list = null;
  let last = input.value || '';
  provinces().then((p) => { all = p; }).catch(() => {});
  input.setAttribute('autocomplete', 'off');
  input.dataset.province = '1';
  const host = input.parentElement;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const close = () => { if (list) { list.remove(); list = null; } hi = -1; };
  const render = () => {
    if (list) list.remove();
    list = document.createElement('div');
    list.className = 'absolute z-50 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-y-auto';
    // up: تفتح للأعلى حتى لا تغطي زر الحفظ تحتها
    Object.assign(list.style, up ? { bottom: '100%', marginBottom: '4px', maxHeight: '11rem', right: '0', left: '0' } : { top: '100%', right: '0', left: '0' });
    if (!items.length) list.innerHTML = '<div class="px-3 py-2 text-sm text-gray-500">لا توجد محافظة بهذا الاسم</div>';
    items.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `w-full px-3 py-2 text-right text-sm border-b last:border-b-0 hover:bg-primary-50 ${i === hi ? 'bg-primary-50 text-primary-700 font-semibold' : 'text-gray-800'}`;
      b.textContent = p;
      b.dataset.pv = p;
      b.addEventListener('mousedown', (e) => { e.preventDefault(); pick(p); }); // eslint-disable-line no-use-before-define
      list.appendChild(b);
    });
    host.appendChild(list);
    const cur = list.children[hi];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  };
  const filter = (showAll) => {
    const n = showAll ? '' : pkey(input.value);
    items = n ? all.filter((p) => pnames(p).some((x) => x.includes(n))) : all.slice();
    hi = n ? (items.length ? 0 : -1) : items.indexOf(last);
  };
  const pick = (p) => {
    input.value = p;
    last = p;
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (onPick) onPick(p);
  };
  const open = async (showAll) => {
    if (!all.length) { try { all = await provinces(); } catch (_) { return; } }
    filter(showAll);
    render();
  };
  input.addEventListener('focus', () => open(true));
  input.addEventListener('click', () => { if (!list) open(true); });
  input.addEventListener('input', () => open(false));
  input.addEventListener('keydown', (e) => {
    if (!list && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { open(!input.value.trim()); e.preventDefault(); return; }
    if (!list) return;
    if (e.key === 'ArrowDown') { hi = Math.min(hi + 1, items.length - 1); render(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    if (e.key === 'Enter') { if (hi >= 0 && items[hi]) pick(items[hi]); e.preventDefault(); e.stopPropagation(); }
    if (e.key === 'Escape') { close(); e.stopPropagation(); }
  });
  input.addEventListener('blur', () => setTimeout(() => {
    close();
    const n = pnorm(input.value);
    if (!n) {
      if (last) { last = ''; input.value = ''; input.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    const hit = resolveProvince(input.value, all);
    if (hit) { if (hit !== last || input.value !== hit) pick(hit); return; }
    input.value = last; // لا تُقبل إلا قيمة من القائمة
  }, 150));
  return { set(v) { input.value = v || ''; last = v || ''; } };
}

export function provinceOptions(list, selected) {
  return `<option value="">— المحافظة —</option>${list.map((p) => `<option ${p === selected ? 'selected' : ''}>${esc(p)}</option>`).join('')}`;
}

export function boxOptions(boxes, selected, { withBalance = true } = {}) {
  return boxes.filter((b) => b.active).map((b) => `<option value="${b.id}" ${String(b.id) === String(selected) ? 'selected' : ''}>${esc(b.name)}${withBalance ? ` (${fmt(b.balance_iqd)} د.ع${b.balance_usd ? ` / ${fmt(b.balance_usd)}$` : ''})` : ''}</option>`).join('');
}

let boxesCache = null;
export async function boxes(force) {
  if (!boxesCache || force) boxesCache = (await api.get('/api/finance/boxes')).rows;
  return boxesCache;
}
let whCache = null;
export async function warehouses(force) {
  if (!whCache || force) whCache = (await api.get('/api/warehouses')).rows;
  return whCache;
}
let supCache = null;
export async function suppliersBrief(force) {
  if (!supCache || force) supCache = (await api.get('/api/suppliers/brief')).rows;
  return supCache;
}

export function qtyLabel(o) {
  return o.is_piece_sale ? `${o.total_pieces} قطعة` : `${o.qty} كارتون`;
}

export function cartonsLabel(c, l) {
  if (!l) return `${fmt(c)}`;
  return `${fmt(c)} + ${fmt(l)}ق`;
}

export { h };
