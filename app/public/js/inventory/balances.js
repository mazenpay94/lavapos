// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويب الأرصدة: الإحصائيات، الجدول بالفرز، «ينفد خلال» مع لوحة تدفق المخزون، ودفعات FIFO للمنتج
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import { twModal, btn, busy } from '../tw.js';
import {
  esc, ic, badge, card, emptyState, spinner, fmtNum, qtyStr, toDate, fmtDateTime,
} from './kit.js';

const SOURCE = {
  OPENING: 'رصيد افتتاحي', ADJ_IN: 'تسوية', TRANSFER_IN: 'نقل وارد', CANCEL: 'إلغاء / تعديل فاتورة', DEFICIT: 'عجز (بيع بالسالب)', SALE: 'بيع', POS: 'نقطة بيع',
};

export const flowKeyOf = (b) => `${Number(b.product_id)}-${Number(b.warehouse_id)}`;

// القطع المفتوحة (عمود «قطع») والرصيد الكلي بالقطع
export const looseOf = (b) => Number(b.pieces_remaining || 0);
export const piecesOf = (b) => Number(b.balance) * (Number(b.pack_size) || 1) + looseOf(b);

function lastMoveDate(b) {
  if (!b.last_movement_date) return null;
  const d = toDate(b.last_movement_date);
  return Number.isNaN(d.getTime()) ? null : d;
}
const dayDiff = (d) => Math.floor((Date.now() - d.getTime()) / 86400000);

function passesLast(b, f) {
  if (!f) return true;
  const d = lastMoveDate(b);
  if (!d) return f === 'never';
  const n = dayDiff(d);
  switch (f) {
    case 'today': return n === 0;
    case 'week': return n <= 7;
    case 'month': return n <= 30;
    case 'old': return n > 30;
    case 'never': return false;
    default: return true;
  }
}

export function filteredBalances(S) {
  const q = (S.search || '').toLowerCase();
  const rows = S.balances.filter((b) => (String(b.product_name || '').toLowerCase().includes(q) || String(b.sku || '').toLowerCase().includes(q))
    && passesLast(b, S.lastMovementFilter) && (!S.excludeNegative || piecesOf(b) >= 0));
  const dir = S.sortDir;
  rows.sort((a, b) => {
    let va; let vb;
    switch (S.sortBy) {
      case 'last_movement': va = lastMoveDate(a)?.getTime() || 0; vb = lastMoveDate(b)?.getTime() || 0; break;
      case 'pieces': va = looseOf(a); vb = looseOf(b); break;
      case 'carton_cost': va = a.carton_cost_iqd || 0; vb = b.carton_cost_iqd || 0; break;
      case 'total_cost': va = a.total_cost_iqd || 0; vb = b.total_cost_iqd || 0; break;
      case 'product_name': va = a.product_name || ''; vb = b.product_name || '';
        return dir === 'asc' ? va.localeCompare(vb, 'ar') : vb.localeCompare(va, 'ar');
      case 'sku': va = a.sku || ''; vb = b.sku || '';
        return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
      default: va = Number(a.balance); vb = Number(b.balance);
        if (va === vb) { va = looseOf(a); vb = looseOf(b); }
    }
    return dir === 'desc' ? vb - va : va - vb;
  });
  return rows;
}

// بطاقات الإحصائيات (تبويب الأرصدة فقط)
export function statsHtml(S) {
  const rows = filteredBalances(S);
  const totalCartons = rows.reduce((s, b) => s + Number(b.balance), 0);
  const totalCost = rows.reduce((s, b) => s + (b.total_cost_iqd || 0), 0);
  const totalFifo = Math.round(rows.reduce((s, b) => s + Number(b.fifo_qty || 0), 0) * 100) / 100;
  const totalPieces = rows.reduce((s, b) => s + piecesOf(b), 0);
  const totalLoose = rows.reduce((s, b) => s + looseOf(b), 0);
  const costs = S.ctx.can('orders.costs');
  return `<div class="grid grid-cols-2 md:grid-cols-5 gap-4">
    <div class="bg-blue-50 border border-blue-200 rounded-xl p-4 text-center"><div class="text-blue-600 text-sm font-medium mb-1">📦 إجمالي الرصيد</div>
      <div class="text-2xl font-bold text-blue-800" title="الكل بالقطع: ${fmtNum(totalPieces)}">${fmtNum(totalCartons)}<span class="text-sm font-normal text-blue-600"> كارتون</span> <span class="text-orange-600">${fmtNum(totalLoose)}</span><span class="text-sm font-normal text-orange-600"> قطعة</span></div></div>
    <div class="bg-indigo-50 border border-indigo-200 rounded-xl p-4 text-center" title="مجموع كراتين دفعات FIFO المتبقية — للمطابقة اليدوية مع كراتين الرصيد">
      <div class="text-indigo-600 text-sm font-medium mb-1">🧮 كراتين FIFO</div><div class="text-2xl font-bold text-indigo-800">${fmtNum(totalFifo)}</div>
      ${totalFifo !== totalCartons ? `<div class="text-xs text-red-600 mt-1">فرق: ${fmtNum(Math.round((totalCartons - totalFifo) * 100) / 100)}</div>` : ''}</div>
    <div class="bg-green-50 border border-green-200 rounded-xl p-4 text-center"><div class="text-green-600 text-sm font-medium mb-1">💰 الكلفة الإجمالية</div>
      <div class="text-2xl font-bold text-green-800">${costs ? fmtNum(totalCost) : '—'} <span class="text-sm">د.ع</span></div></div>
    <div class="bg-purple-50 border border-purple-200 rounded-xl p-4 text-center"><div class="text-purple-600 text-sm font-medium mb-1">📋 عدد المنتجات</div>
      <div class="text-2xl font-bold text-purple-800">${rows.length}</div></div>
    <div class="bg-orange-50 border border-orange-200 rounded-xl p-4 text-center"><div class="text-orange-600 text-sm font-medium mb-1">🏪 المخازن</div>
      <div class="text-2xl font-bold text-orange-800">${S.warehouses.filter((w) => w.active !== 0 && w.active !== false).length}</div></div>
  </div>`;
}

function flowChip(b) {
  const bal = piecesOf(b);
  const out30 = Number(b.out_30d ?? 0);
  const dl = b.days_left != null ? Number(b.days_left) : null;
  const cls = bal <= 0 ? 'bg-red-600 text-white ring-red-700'
    : out30 === 0 || dl == null ? 'bg-gray-100 text-gray-500 ring-gray-200'
      : dl <= 7 ? 'bg-red-100 text-red-700 ring-red-200'
        : dl <= 30 ? 'bg-amber-100 text-amber-700 ring-amber-200' : 'bg-green-100 text-green-700 ring-green-200';
  const txt = bal <= 0 ? 'نافد'
    : out30 === 0 || dl == null ? 'بلا صرف'
      : dl <= 7 ? `ينفد خلال ${dl} أيام`
        : dl <= 30 ? `ينفد خلال ${dl} يوم` : dl > 99 ? '+99 يوم' : `ينفد خلال ${dl} يوم`;
  return `<span data-flow title="عرض تدفق المخزون (دخول/خروج آخر 30 يوم)" class="px-2 py-1 rounded text-xs cursor-pointer select-none ring-1 ring-inset whitespace-nowrap ${cls}">${txt}</span>`;
}

function lastMoveChip(b) {
  const d = lastMoveDate(b);
  if (!d) return '<span class="text-gray-400 text-xs">-</span>';
  const n = dayDiff(d);
  const cls = n === 0 ? 'bg-green-100 text-green-700' : n <= 7 ? 'bg-blue-100 text-blue-700' : n <= 30 ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700';
  const txt = n === 0 ? 'اليوم' : n === 1 ? 'أمس' : n <= 7 ? `${n} أيام` : n <= 30 ? `${Math.floor(n / 7)} أسبوع` : `${Math.floor(n / 30)} شهر`;
  return `<span class="px-2 py-1 rounded text-xs ${cls}">${txt}</span>`;
}

export function renderBalances(S, box, { onAdjust, onCarton }) {
  const manage = S.ctx.can('inventory.manage');
  const costs = S.ctx.can('orders.costs');
  const rows = filteredBalances(S);
  if (!rows.length) { box.innerHTML = card(emptyState('لا توجد أرصدة'), 'none'); return; }
  const cols = [
    { key: 'product_name', label: 'المنتج', align: 'text-right' },
    { key: 'sku', label: 'الكود', align: 'text-right' },
    { key: '', label: 'المخزن', align: 'text-right' },
    { key: 'balance', label: 'كراتين', align: 'text-center' },
    { key: 'pieces', label: 'قطع', align: 'text-center' },
    { key: 'last_movement', label: 'آخر حركة', align: 'text-center' },
    { key: '', label: 'ينفد خلال', align: 'text-center' },
    { key: 'carton_cost', label: 'كلفة الكارتون', align: 'text-center' },
    { key: 'total_cost', label: 'الكلفة الكلية', align: 'text-center' },
    ...(manage ? [{ key: '', label: 'تسوية', align: 'text-center' }] : []),
  ];
  const ncol = cols.length;
  box.innerHTML = card(`<div class="overflow-x-auto"><table class="w-full min-w-[600px]">
    <thead class="bg-gray-50 border-b border-gray-200"><tr>${cols.map((c) => `<th ${c.key ? `data-sort="${c.key}"` : ''} class="px-4 py-3 ${c.align} text-sm font-medium text-gray-700 ${c.key ? 'cursor-pointer hover:bg-gray-100 select-none' : ''}">${c.label}${c.key && S.sortBy === c.key ? `<span class="mr-1">${S.sortDir === 'desc' ? ' ▼' : ' ▲'}</span>` : ''}</th>`).join('')}</tr></thead>
    <tbody class="divide-y divide-gray-100">${rows.map((b) => {
    const key = flowKeyOf(b);
    const bal = Number(b.balance);
    return `<tr class="hover:bg-blue-50 cursor-pointer" data-row="${key}">
        <td class="px-4 py-3 text-sm font-medium text-gray-900">${esc(b.product_name)}</td>
        <td class="px-4 py-3 text-sm font-mono text-gray-600">${esc(b.sku)}</td>
        <td class="px-4 py-3 text-sm text-gray-600">${esc(b.warehouse_name)}</td>
        <td class="px-4 py-3 text-center">${badge(esc(qtyStr(bal)), bal > 0 ? 'success' : bal < 0 ? 'danger' : 'default')}
          ${b.fifo_qty != null && Number(b.fifo_qty) !== bal ? `<div class="text-[11px] text-indigo-600 mt-1" title="إجمالي كراتين FIFO المتبقية">FIFO: ${fmtNum(b.fifo_qty)}</div>` : ''}</td>
        <td class="px-4 py-3 text-center" data-pcs="${looseOf(b)}" title="${esc(`التعبئة ${b.pack_size} قطعة بالكارتون — الكل ${fmtNum(piecesOf(b))} قطعة`)}">${looseOf(b)
    ? `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${looseOf(b) < 0 ? 'bg-red-100 text-red-800' : 'bg-orange-100 text-orange-800'}" dir="ltr">${fmtNum(looseOf(b))}</span>` : '<span class="text-gray-400 text-sm">0</span>'}</td>
        <td class="px-4 py-3 text-center text-sm">${lastMoveChip(b)}</td>
        <td class="px-4 py-3 text-center text-sm">${flowChip(b)}</td>
        <td class="px-4 py-3 text-center text-sm"><span class="font-medium ${b.unit_cost_currency === 'USD' ? 'text-green-600' : 'text-blue-600'}">${costs ? fmtNum(b.carton_cost_iqd || 0) : '—'}</span><span class="text-xs text-gray-400 mr-1">${b.unit_cost_currency === 'USD' ? '($)' : ''}</span></td>
        <td class="px-4 py-3 text-center text-sm font-bold text-gray-800">${costs ? fmtNum(b.total_cost_iqd || 0) : '—'}</td>
        ${manage ? `<td class="px-4 py-3 text-center"><div class="inline-flex items-center gap-1">
          <button type="button" data-adj class="px-2 py-1 rounded-lg text-xs font-medium bg-orange-50 text-orange-600 hover:bg-orange-100 border border-orange-200" title="تسوية رصيد ${esc(b.product_name)} في ${esc(b.warehouse_name)}">تسوية</button>
          <button type="button" data-open class="px-2 py-1 rounded-lg text-xs font-medium bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200" title="فك كارتون إلى قطع">فك</button>
          <button type="button" data-close class="px-2 py-1 rounded-lg text-xs font-medium bg-purple-50 text-purple-600 hover:bg-purple-100 border border-purple-200" title="إغلاق قطع مفتوحة إلى كارتون">غلق</button>
        </div></td>` : ''}
      </tr>${S.expandedFlow === key ? `<tr data-flowrow><td colspan="${ncol}" class="bg-gray-50 px-4 py-4" data-flowbox></td></tr>` : ''}`;
  }).join('')}</tbody></table></div>`, 'none');

  box.querySelectorAll('[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (S.sortBy === k) S.sortDir = S.sortDir === 'desc' ? 'asc' : 'desc';
    else { S.sortBy = k; S.sortDir = 'desc'; }
    S.syncSort?.();
    renderBalances(S, box, { onAdjust, onCarton });
  }));
  const rowOf = (el) => rows.find((x) => flowKeyOf(x) === el.closest('[data-row]').dataset.row);
  box.querySelectorAll('[data-row]').forEach((tr) => tr.addEventListener('click', (e) => {
    const b = rowOf(tr);
    if (e.target.closest('[data-flow]')) { e.stopPropagation(); toggleFlow(S, box, b, { onAdjust, onCarton }); return; }
    if (e.target.closest('[data-adj]')) { e.stopPropagation(); onAdjust(b); return; }
    if (e.target.closest('[data-open]')) { e.stopPropagation(); onCarton('open', b); return; }
    if (e.target.closest('[data-close]')) { e.stopPropagation(); onCarton('close', b); return; }
    openFifoBatches(S, b);
  }));
  if (S.expandedFlow) paintFlow(S, box);
}

// ===== لوحة تدفق المخزون — أكورديون تحت الصف المنقور، واحدة مفتوحة فقط =====
async function toggleFlow(S, box, b, handlers) {
  const key = flowKeyOf(b);
  if (S.expandedFlow === key) {
    S.expandedFlow = null; S.flow = null; S.flowKey = null;
    renderBalances(S, box, handlers);
    return;
  }
  S.expandedFlow = key; S.flow = { loading: true }; S.flowKey = key;
  renderBalances(S, box, handlers);
  try {
    const data = await api.get(`/api/inventory/flow${qs({ product_id: b.product_id, warehouse_id: b.warehouse_id, days: 30 })}`, { quiet: true });
    if (S.flowKey !== key) return;
    S.flow = { data };
  } catch (e) {
    if (S.flowKey !== key) return;
    S.flow = { error: e.message || 'فشل جلب تدفق المخزون' };
  }
  paintFlow(S, box);
}

function paintFlow(S, box) {
  const cell = box.querySelector('[data-flowbox]');
  if (!cell || !S.flow) return;
  const close = () => {
    S.expandedFlow = null; S.flow = null; S.flowKey = null;
    box.querySelector('[data-flowrow]')?.remove();
  };
  if (S.flow.loading) { cell.innerHTML = `<div class="flex items-center justify-center py-6">${spinner('sm')}</div>`; return; }
  if (S.flow.error) {
    cell.innerHTML = `<div class="flex items-center justify-between"><span class="text-sm text-red-600">${esc(S.flow.error)}</span>
      <button type="button" data-fx class="text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded p-1" title="إغلاق">${ic('x', 'w-4 h-4')}</button></div>`;
  } else cell.innerHTML = flowPanel(S.flow.data);
  cell.querySelector('[data-fx]')?.addEventListener('click', close);
}

// SVG بحت — نفس رسم البرنامج الحالي
function flowPanel(flow) {
  const days = flow.days || [];
  const n = days.length;
  const balance = Number(flow.balance);
  const daysLeft = flow.days_left != null ? Number(flow.days_left) : null;
  const net = Number(flow.net);
  const balAt = new Array(n);
  let acc = balance;
  for (let i = n - 1; i >= 0; i -= 1) { balAt[i] = acc; acc -= Number(days[i].in) - Number(days[i].out); }
  const W = 720; const H = 200; const padL = 8; const padR = 8;
  const yTop = 12; const yLineBottom = 118; const yBase = 156; const maxBarH = 32;
  const futureDays = daysLeft != null ? Math.min(daysLeft, 30) : 0;
  const totalSlots = Math.max(n + futureDays, 2);
  const x = (i) => padL + (i / (totalSlots - 1)) * (W - padL - padR);
  const yMin = Math.min(0, ...(n ? balAt : [0]));
  const yMax = Math.max(1, ...(n ? balAt : [1]));
  const ySpan = yMax - yMin || 1;
  const y = (v) => yTop + ((yMax - v) / ySpan) * (yLineBottom - yTop);
  const linePath = n ? balAt.map((v, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ') : '';
  const areaPath = n ? `${linePath} L ${x(n - 1).toFixed(1)} ${yLineBottom} L ${x(0).toFixed(1)} ${yLineBottom} Z` : '';
  const maxFlow = Math.max(1, ...days.map((d) => Math.max(Number(d.in), Number(d.out))));
  const step = (W - padL - padR) / (totalSlots - 1);
  const barW = Math.max(2, Math.min(10, step * 0.6));
  let proj = null; let dot = null;
  if (daysLeft != null && n > 0) {
    const x1 = x(n - 1); const y1 = y(balAt[n - 1]);
    if (daysLeft <= futureDays) { proj = { x1, y1, x2: x(n - 1 + daysLeft), y2: y(0) }; dot = { cx: proj.x2, cy: proj.y2 }; } else {
      const vEdge = balAt[n - 1] * (1 - futureDays / daysLeft);
      proj = { x1, y1, x2: x(n - 1 + futureDays), y2: y(vEdge) };
    }
  }
  const tile = (label, val, cls = 'text-gray-800') => `<div class="bg-white border border-gray-200 rounded-lg px-3 py-2 text-center"><div class="text-xs text-gray-500">${label}</div><div class="text-sm font-bold ${cls}">${val}</div></div>`;
  const svg = n === 0 ? '<div class="text-sm text-gray-400 text-center py-4">لا توجد حركات خلال الفترة</div>'
    : `<div class="bg-white border border-gray-200 rounded-lg p-2"><svg viewBox="0 0 ${W} ${H}" class="w-full h-auto max-h-56" style="direction:ltr">
      <line x1="${padL}" y1="${y(0)}" x2="${W - padR}" y2="${y(0)}" stroke="#e5e7eb" stroke-width="1" stroke-dasharray="3 3"/>
      <path d="${areaPath}" fill="#6366f1" opacity="0.12"/><path d="${linePath}" fill="none" stroke="#6366f1" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="${x(n - 1)}" cy="${y(balAt[n - 1])}" r="3.5" fill="#6366f1"/>
      ${proj ? `<line x1="${proj.x1}" y1="${proj.y1}" x2="${proj.x2}" y2="${proj.y2}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="5 4"/>` : ''}
      ${dot ? `<circle cx="${dot.cx}" cy="${dot.cy}" r="4" fill="#ef4444"/><text x="${Math.min(dot.cx, W - 90)}" y="${Math.max(dot.cy - 8, 10)}" font-size="11" fill="#ef4444" text-anchor="middle">النفاد المتوقّع</text>` : ''}
      <line x1="${padL}" y1="${yBase}" x2="${W - padR}" y2="${yBase}" stroke="#d1d5db" stroke-width="1"/>
      ${days.map((d, i) => {
    const inQ = Number(d.in); const outQ = Number(d.out); const cx = x(i);
    return `<g>${inQ > 0 ? `<rect x="${cx - barW / 2}" y="${yBase - (inQ / maxFlow) * maxBarH}" width="${barW}" height="${(inQ / maxFlow) * maxBarH}" fill="#22c55e" opacity="0.85"><title>${esc(d.d)} — دخول ${fmtNum(inQ)}</title></rect>` : ''}${outQ > 0 ? `<rect x="${cx - barW / 2}" y="${yBase}" width="${barW}" height="${(outQ / maxFlow) * maxBarH}" fill="#ef4444" opacity="0.85"><title>${esc(d.d)} — خروج ${fmtNum(outQ)}</title></rect>` : ''}</g>`;
  }).join('')}
      <text x="${x(0)}" y="${H - 4}" font-size="10" fill="#9ca3af" text-anchor="start">${esc(days[0].d)}</text>
      <text x="${x(n - 1)}" y="${H - 4}" font-size="10" fill="#9ca3af" text-anchor="end">${esc(days[n - 1].d)}</text></svg>
      <div class="flex items-center gap-4 justify-center text-[11px] text-gray-500 pt-1">
        <span class="flex items-center gap-1"><span class="inline-block w-3 h-0.5 bg-indigo-500 rounded"></span> الرصيد</span>
        <span class="flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 bg-green-500 rounded-sm"></span> دخول</span>
        <span class="flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 bg-red-500 rounded-sm"></span> خروج</span>
        ${proj ? '<span class="flex items-center gap-1"><span class="inline-block w-3 border-t border-dashed border-red-500"></span> إسقاط النفاد</span>' : ''}</div></div>`;
  return `<div class="space-y-3" dir="rtl"><div class="flex items-center justify-between"><h4 class="text-sm font-bold text-gray-800">📈 تدفق المخزون — آخر 30 يوم</h4>
      <button type="button" data-fx class="text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded p-1" title="إغلاق">${ic('x', 'w-4 h-4')}</button></div>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
      ${tile('معدل الصرف اليومي', `${fmtNum(Number(flow.out_rate))} <span class="text-[10px] font-normal text-gray-400">كرتون/يوم</span>`)}
      ${tile('صافي التدفق', `${net > 0 ? '+' : ''}${fmtNum(net)}`, net < 0 ? 'text-red-600' : 'text-green-600')}
      ${tile('الرصيد الحالي', fmtNum(balance))}
      ${tile('ينفد خلال', daysLeft != null ? `${fmtNum(daysLeft)} يوم` : '—', 'text-red-600')}
    </div>${svg}</div>`;
}

// ===== دفعات FIFO المتاحة لمنتج بمخزن (تعديل الكلفة للأدمن) =====
export async function openFifoBatches(S, row) {
  const isAdmin = S.ctx.can('admin');
  const st = { rows: null, editing: null };
  const m = twModal({ title: `دفعات FIFO المتاحة - ${row.product_name || ''}${row.warehouse_name ? ` (${row.warehouse_name})` : ''}`, body: '' });
  const paint = () => {
    if (!st.rows) { m.body.innerHTML = `<div class="text-center py-8">${spinner('lg')}<p class="mt-4 text-gray-500">جاري التحميل...</p></div>`; return; }
    const vis = st.rows.filter((b) => Number(b.warehouse_id) === Number(row.warehouse_id));
    if (!vis.length) { m.body.innerHTML = `<div class="text-center py-8">${ic('package', 'w-12 h-12 text-gray-300 mx-auto mb-3')}<p class="text-gray-500">لا توجد دفعات متاحة</p></div>`; return; }
    const total = Math.round(vis.reduce((s, b) => s + Number(b.qty_remaining || 0), 0) * 100) / 100;
    m.body.innerHTML = `<div class="space-y-3 max-h-[60vh] overflow-y-auto">
      <div class="flex items-center justify-between px-2 text-sm text-gray-600"><span>${vis.length} دفعة</span><span class="font-medium">المتبقي الكلي: ${total}</span></div>
      ${vis.map((b, i) => {
    const isUSD = b.cost_price_usd && Number(b.cost_price_usd) > 0;
    const editing = st.editing === b.id;
    const partly = Number(b.qty_remaining) < Number(b.qty_received);
    const costTxt = b.cost_price_iqd == null ? '—' : isUSD ? `$ ${fmtNum(b.cost_price_usd)}` : `${fmtNum(b.cost_price_iqd)} د.ع`;
    const note = b.source_type && b.source_type !== 'PURCHASE' ? (SOURCE[b.source_type] || b.source_type) : '';
    return `<div class="border rounded-lg p-3 bg-white hover:bg-gray-50" data-batch="${b.id}">
          <div class="flex items-center justify-between mb-2"><div class="flex items-center gap-2"><span class="bg-blue-100 text-blue-700 px-2 py-0.5 rounded text-xs font-bold">#${i + 1}</span>
            <span class="text-sm font-medium">${esc(b.warehouse_name || '-')}</span>${b.invoice_number ? `<span class="text-xs text-gray-500">فاتورة #${esc(b.invoice_number)}</span>` : ''}</div>
            <span class="text-xs text-gray-500">${esc(fmtDateTime(b.created_at))}</span></div>
          <div class="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
            <div><span class="text-xs text-gray-500 block">مستلم</span><span class="font-medium">${esc(b.qty_received)}</span></div>
            <div><span class="text-xs text-gray-500 block">متبقي</span>${badge(esc(b.qty_remaining), Number(b.qty_remaining) > 0 ? 'success' : 'default')}</div>
            <div><div class="flex items-center gap-1"><span class="text-xs text-gray-500 block">الكلفة</span>
              ${isAdmin && !editing ? `<button type="button" data-edit class="text-blue-600 hover:text-blue-800" title="تعديل الكلفة">${ic('pencil', 'w-3 h-3')}</button>` : ''}</div>
              ${!editing ? `<span class="font-medium" dir="ltr">${costTxt}</span>` : ''}</div>
            <div><span class="text-xs text-gray-500 block">المورد</span><span class="text-xs">${esc(b.supplier_name || '-')}</span></div>
          </div>
          ${!editing && isUSD && b.exchange_rate ? `<div class="mt-2 text-xs text-gray-500">سعر الصرف وقت الاستلام: <span dir="ltr">${fmtNum(b.exchange_rate)} د.ع</span></div>` : ''}
          ${editing ? `<div class="mt-3 p-3 bg-blue-50 rounded border border-blue-200 space-y-2">
            ${partly ? `<div class="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">${ic('alert-circle', 'w-4 h-4 flex-shrink-0 mt-0.5')}<span>هذه الدفعة مستخدمة جزئياً (${Math.round((Number(b.qty_received) - Number(b.qty_remaining)) * 100) / 100} من ${esc(b.qty_received)}). الفواتير السابقة لن تتأثر (كلفتها محفوظة)، لكن المبيعات المستقبلية من المتبقي ستستخدم الكلفة الجديدة.</span></div>` : ''}
            <div class="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div><label class="text-xs text-gray-600 block mb-1">كلفة د.ع</label><input type="number" min="0" data-ciqd value="${esc(b.cost_price_iqd ?? '')}" class="w-full border rounded px-2 py-1 text-sm" dir="ltr"></div>
              <div><label class="text-xs text-gray-600 block mb-1">كلفة $ (اختياري)</label><input type="number" min="0" step="any" data-cusd value="${b.cost_price_usd ? esc(b.cost_price_usd) : ''}" class="w-full border rounded px-2 py-1 text-sm" dir="ltr"></div>
              <div><label class="text-xs text-gray-600 block mb-1">سعر الصرف (اختياري)</label><input type="number" min="0" data-crate value="${b.exchange_rate ? esc(b.exchange_rate) : ''}" class="w-full border rounded px-2 py-1 text-sm" dir="ltr"></div>
            </div>
            <div class="flex gap-2 justify-end pt-1">${btn('ghost', 'sm', 'إلغاء', 'data-ecancel')}${btn('primary', 'sm', 'حفظ', 'data-esave')}</div></div>` : ''}
          ${note ? `<p class="text-xs text-gray-500 mt-2">📝 ${esc(note)}</p>` : ''}
        </div>`;
  }).join('')}</div>`;
    m.body.querySelectorAll('[data-batch]').forEach((el) => {
      const id = Number(el.dataset.batch);
      el.querySelector('[data-edit]')?.addEventListener('click', () => { st.editing = id; paint(); });
      el.querySelector('[data-ecancel]')?.addEventListener('click', () => { st.editing = null; paint(); });
      el.querySelector('[data-esave]')?.addEventListener('click', async (e) => {
        const saveBtn = e.currentTarget;
        const orig = st.rows.find((x) => x.id === id) || {};
        let iqd = Number(el.querySelector('[data-ciqd]').value);
        const usdRaw = el.querySelector('[data-cusd]').value;
        const rateRaw = el.querySelector('[data-crate]').value;
        const usd = usdRaw ? Number(usdRaw) : null;
        const rate = rateRaw ? Number(rateRaw) : null;
        if (!Number.isFinite(iqd) || iqd < 0) { toast('كلفة الدينار غير صالحة', 'err'); return; }
        if (usd !== null && (!Number.isFinite(usd) || usd < 0)) { toast('كلفة الدولار غير صالحة', 'err'); return; }
        if (rate !== null && (!Number.isFinite(rate) || rate < 0)) { toast('سعر الصرف غير صالح', 'err'); return; }
        // تغيير الدولار أو سعر الصرف ⇒ كلفة الدينار = الدولار × الصرف
        if (usd > 0 && rate > 0 && (usd !== Number(orig.cost_price_usd || 0) || rate !== Number(orig.exchange_rate || 0))) iqd = Math.round(usd * rate);
        busy(saveBtn, true);
        try {
          await api.put(`/api/inventory/batches/${id}`, { cost_price_iqd: iqd, cost_price_usd: usd, exchange_rate: rate });
          toast('تم تحديث كلفة الدفعة', 'ok');
          st.editing = null;
          st.rows = (await api.get(`/api/inventory/batches${qs({ product_id: row.product_id })}`)).rows;
          paint();
          if (S.reloadBalances) S.reloadBalances();
        } catch (_) { busy(saveBtn, false); }
      });
    });
  };
  paint();
  try {
    st.rows = (await api.get(`/api/inventory/batches${qs({ product_id: row.product_id })}`, { quiet: true })).rows;
  } catch (_) {
    toast('خطأ في جلب دفعات FIFO', 'err');
    st.rows = [];
  }
  paint();
}
