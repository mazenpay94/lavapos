// © 2026 Lava Tools — MIT License (see LICENSE)
// تفاصيل فاتورة الشراء (التأكيد، الحذف، كود الاستلام، تغيير المورد، نسخ الفاتورة، التعديل، المصاريف الموزعة، ذمة التاجر)
// + قائمة الاستلام/الكلف للطباعة — مثل البرنامج الحالي
import { api } from '../api.js';
import { esc, toast } from '../ui.js';
import {
  twModal, twPlain, btn, btnCls, busy, twConfirm,
} from '../tw.js';
import {
  ic, money, badge, store, balanceOf, dateEN, timeEN, printHtml, nfmt, loadBoxes,
} from './util.js';

// سعر الصنف كما يُعرض: الكارتون (أو القطعة للقطع) صافٍ بعد الخصم وبعملته
export const itemPrice = (it) => (it.is_pieces ? Number(it.unit_cost) || 0 : Number(it.carton_cost) || 0);
// السعر قبل الخصم بالقطعة (للتعديل والنسخ)
export function grossUnit(it) {
  if (it.gross_unit_cost !== null && it.gross_unit_cost !== undefined) return Number(it.gross_unit_cost) || 0;
  const d = Number(it.discount_pct) || 0;
  return d > 0 && d < 100 ? (Number(it.unit_cost) || 0) / (1 - d / 100) : Number(it.unit_cost) || 0;
}
// بند الفاتورة ⇐ صف نموذج الفاتورة (للنسخ والتعديل)
export function itemToRow(it, withId) {
  const pack = Number(it.pack_size) || Number(it.product_pack_size) || 1;
  const isPiece = !!it.is_pieces;
  const gu = grossUnit(it);
  const row = {
    product_id: it.product_id,
    product_name: it.product_name,
    product_sku: it.sku || '',
    supplier_code: it.supplier_code || '',
    qty: isPiece ? 0 : Number(it.qty) || 0,
    pack_size: pack,
    unit_cost: Math.round(gu * 10000) / 10000,
    carton_cost: isPiece ? Math.round(gu * pack * 10000) / 10000 : Math.round(gu * pack * 100) / 100,
    currency: it.currency === 'USD' ? 'USD' : 'IQD',
    is_piece_purchase: isPiece,
    pieces_qty: isPiece ? Number(it.qty) || 0 : 0,
    discount_percent: Number(it.discount_pct) || 0,
  };
  if (withId) {
    row.id = it.id;
    row._received = Number(it.qty_received) || 0;
  }
  return row;
}

export function effectiveStatus(inv) {
  const bal = balanceOf(inv.supplier_id);
  const debt = (Number(bal.balance_iqd) || 0) + (Number(bal.balance_usd) || 0) * (store.rate || 1500);
  return store.balances.has(Number(inv.supplier_id)) && debt <= 0 ? 'PAID' : inv.payment_status;
}
export const payBadge = (s) => badge(s === 'PAID' ? 'مدفوع' : s === 'PARTIAL' ? 'جزئي' : 'غير مدفوع', s === 'PAID' ? 'success' : s === 'PARTIAL' ? 'warning' : 'danger');
export const statusBadge = (s) => badge(s === 'CONFIRMED' ? 'مؤكدة' : 'مسودة', s === 'CONFIRMED' ? 'success' : 'warning');

export async function invoiceDetailsModal(invoiceId, {
  isAdmin, onUpdated, onQuickPayment, onEdit, onDuplicate,
}) {
  let inv = (await api.get(`/api/purchases/${invoiceId}`)).invoice;
  const S = {
    sortAZ: false, rate: store.rate || 1500, wh: '', supSearch: '', supOpen: false, receiptDraft: inv.receipt_code || '',
  };
  const mainWh = store.warehouses.find((w) => w.is_default) || store.warehouses[0];
  S.wh = mainWh ? mainWh.id : '';
  const m = twModal({ title: `فاتورة شراء #${inv.invoice_number}`, size: 'xl', body: '<div class="space-y-6 max-h-[75vh] overflow-y-auto px-1" data-root></div>' });
  const root = m.body.querySelector('[data-root]');
  const reload = async (closeAfter) => {
    if (onUpdated) await onUpdated();
    if (closeAfter) { m.close(); return; }
    inv = (await api.get(`/api/purchases/${inv.id}`)).invoice;
    S.receiptDraft = inv.receipt_code || '';
    draw();
  };
  const sup = () => store.suppliers.find((s) => s.id === inv.supplier_id);
  function draw() {
    const items = inv.items || [];
    const list = S.sortAZ ? [...items].sort((a, b) => String(a.product_name || '').localeCompare(String(b.product_name || ''), 'ar')) : items;
    const ti = Number(inv.total_iqd || 0);
    const tu = Number(inv.total_usd || 0);
    const bal = inv.supplier_balance || balanceOf(inv.supplier_id);
    const bi = Number(bal.balance_iqd ?? bal.iqd) || 0;
    const bu = Number(bal.balance_usd ?? bal.usd) || 0;
    const eff = (() => {
      const debt = bi + bu * (S.rate || 1500);
      return debt <= 0 ? 'PAID' : inv.payment_status;
    })();
    const supList = store.suppliers.filter((s) => !S.supSearch || s.name.includes(S.supSearch));
    const received = items.some((it) => Number(it.qty_received) > 0);
    root.innerHTML = `
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div class="bg-gray-50 p-3 rounded-lg relative"><p class="text-xs text-gray-500">المورد</p>
          <div class="relative"><input type="text" data-sup value="${esc(S.supOpen ? S.supSearch : (inv.supplier_name || ''))}" class="mt-1 w-full border rounded px-2 py-1 text-sm font-bold" placeholder="ابحث عن مورد...">
            ${S.supOpen && supList.length ? `<div class="absolute z-50 w-full bg-white border rounded shadow-lg max-h-40 overflow-y-auto mt-1">${supList.map((s) => `<div data-sup-pick="${s.id}" class="px-3 py-2 text-sm cursor-pointer hover:bg-blue-50 ${s.id === inv.supplier_id ? 'bg-blue-100 font-bold' : ''}">${esc(s.name)}</div>`).join('')}</div>` : ''}
          </div></div>
        <div class="bg-gray-50 p-3 rounded-lg"><p class="text-xs text-gray-500">التاريخ</p><p class="font-bold">${dateEN(inv.created_at)}</p></div>
        <div class="bg-gray-50 p-3 rounded-lg"><p class="text-xs text-gray-500">الحالة</p><div class="mt-1">${statusBadge(inv.status)}</div></div>
        <div class="bg-gray-50 p-3 rounded-lg"><p class="text-xs text-gray-500">حالة الدفع</p><div class="mt-1">${payBadge(eff)}</div></div>
        <div class="bg-gray-50 p-3 rounded-lg"><p class="text-xs text-gray-500">كود الاستلام</p>
          <input type="text" data-rc value="${esc(S.receiptDraft)}" maxlength="60" class="mt-1 w-full border rounded px-2 py-1 text-sm font-bold disabled:opacity-60" placeholder="كود الشحنة/الوصل..."></div>
      </div>
      ${inv.status === 'DRAFT' ? `<div class="bg-yellow-50 border border-yellow-200 rounded-lg p-4 flex items-start gap-3">${ic('alert-circle', 'w-5 h-5 text-yellow-600 flex-shrink-0 mt-0.5')}
        <div><p class="font-medium text-yellow-800">هذه الفاتورة مسودة</p><p class="text-sm text-yellow-700">يجب تأكيد الفاتورة لإدخال المنتجات للمخزون وإضافة الذمة على المورد</p></div></div>` : ''}
      <div class="border rounded-lg overflow-hidden">
        <div class="bg-gray-50 px-4 py-2 border-b flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-2 flex-wrap">${ic('package', 'w-4 h-4 text-gray-500')}<span class="font-medium text-gray-700">عناصر الفاتورة (${items.length})</span>
            <button type="button" data-az class="px-2 py-0.5 text-xs font-medium rounded border transition-colors ${S.sortAZ ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-500 border-gray-300 hover:bg-gray-50'}">A-Z</button>
            <button type="button" data-dup title="نسخ نفس المنتجات والكميات إلى فاتورة شراء جديدة" class="px-2 py-0.5 text-xs bg-indigo-100 text-indigo-700 border border-indigo-300 rounded hover:bg-indigo-200 transition-colors flex items-center gap-1">${ic('copy', 'w-3 h-3')} نسخ الفاتورة</button>
          </div>
          ${inv.status === 'CONFIRMED' ? btn('secondary', 'sm', `${ic('edit-2', 'w-4 h-4 ml-1')}تعديل`, 'data-edit') : ''}
        </div>
        <div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b"><tr>
          <th class="px-4 py-2 text-right text-xs font-medium text-gray-700 w-8">#</th><th class="px-4 py-2 text-right text-xs font-medium text-gray-700">المنتج</th>
          <th class="px-4 py-2 text-right text-xs font-medium text-gray-700 w-16">الكمية</th><th class="px-4 py-2 text-right text-xs font-medium text-gray-700 w-24">سعر الوحدة</th>
          <th class="px-4 py-2 text-right text-xs font-medium text-gray-700 w-28">الإجمالي</th></tr></thead>
          <tbody class="divide-y">${list.map((it, i) => {
    const zero = Number(it.qty) === 0;
    const price = itemPrice(it);
    const line = Number(it.line_total) || 0;
    return `<tr class="hover:bg-gray-50 ${zero ? 'bg-gray-100 opacity-50' : ''}">
              <td class="px-4 py-2 text-sm text-gray-500">${i + 1}</td>
              <td class="px-4 py-2 text-sm"><div class="font-medium ${zero ? 'line-through text-gray-400' : ''}">${esc(it.product_name || `منتج #${it.product_id}`)}</div>
                ${it.sku ? `<div class="text-xs text-gray-500">${esc(it.sku)}</div>` : ''}</td>
              <td class="px-4 py-2 text-sm text-center">${it.is_pieces ? `<span class="text-orange-600 font-medium">${it.qty || 0} <span class="text-[10px]">قطعة</span></span>` : `<span>${it.qty}</span>`}</td>
              <td class="px-4 py-2 text-sm">${it.currency === 'USD' ? `<div class="text-green-600">${money(Math.round(price * 10000) / 10000, 'USD')}</div>` : `<div>${money(Math.round(price), 'IQD')}</div>`}
                ${Number(it.discount_pct) > 0 ? `<div class="text-[10px] text-amber-700">بعد خصم ${Number(it.discount_pct)}%</div>` : ''}</td>
              <td class="px-4 py-2 text-sm font-medium">${line !== 0 ? (it.currency === 'USD' ? `<div class="${line < 0 ? 'text-red-600' : 'text-green-600'}">${money(line, 'USD')}</div>` : `<div class="${line < 0 ? 'text-red-600' : ''}">${money(Math.round(line), 'IQD')}</div>`) : ''}</td></tr>`;
  }).join('')}</tbody></table></div></div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="text-center p-4 bg-gray-50 rounded-lg"><p class="text-sm text-gray-500">إجمالي الدينار</p><p class="text-xl font-bold">${money(ti, 'IQD')}</p></div>
        <div class="text-center p-4 bg-green-50 border border-green-200 rounded-lg"><p class="text-sm text-green-600">إجمالي الدولار</p><p class="text-xl font-bold text-green-700">${money(tu, 'USD')}</p></div>
        <div class="text-center p-4 bg-blue-50 border border-blue-200 rounded-lg"><p class="text-sm text-blue-600">الإجمالي الكلي</p>
          <p class="text-xl font-bold text-blue-700" data-grand>${money(Math.round(ti + tu * S.rate), 'IQD')}</p>
          <div class="flex items-center justify-center gap-1 mt-1"><span class="text-xs text-gray-500">$1 =</span>
            <input type="number" min="1" step="0.01" dir="ltr" data-rate value="${S.rate}" class="w-16 px-1 py-0.5 border border-gray-300 rounded text-xs text-center" style="font-family:system-ui,-apple-system,sans-serif">
            <span class="text-xs text-gray-500">د.ع</span></div></div>
      </div>
      ${(inv.landed && inv.landed.length) || (inv.status === 'CONFIRMED' && received) ? `<div class="bg-purple-50 border border-purple-200 rounded-lg p-3">
        <div class="flex items-center justify-between mb-2"><h3 class="font-bold text-purple-800 text-sm flex items-center gap-2">${ic('package', 'w-4 h-4')}مصاريف موزَّعة على كلفة البضاعة (FIFO)</h3>
          ${inv.status === 'CONFIRMED' && received ? '<button type="button" data-landed class="px-2 py-0.5 text-xs bg-white text-purple-700 border border-purple-300 rounded hover:bg-purple-100">+ توزيع مصاريف</button>' : ''}</div>
        <div class="space-y-1.5">${(inv.landed || []).map((a) => `<div class="flex items-center justify-between bg-white rounded px-2 py-1.5 text-xs border border-purple-100">
          <div class="flex-1 min-w-0"><div class="font-medium text-gray-700">${a.category === 'REMITTANCE' ? '🏦 أجور حوالة' : '🚛 مصروف نقل'}</div>
            ${a.notes ? `<div class="text-[10px] text-gray-500 truncate">${esc(a.notes)}</div>` : ''}
            <div class="text-[10px] text-gray-400 mt-0.5">${a.user_name ? `بواسطة ${esc(a.user_name)}` : ''}${a.at ? ` · ${dateEN(a.at)} ${timeEN(a.at)}` : ''}</div></div>
          <div class="text-left shrink-0 mr-2"><div class="font-bold text-purple-800" dir="ltr">${nfmt(a.amount_iqd)} د.ع</div>
            <div class="text-[10px] text-gray-500">${a.batch_count} دفعة · ${Math.round(Number(a.total_units) * 100) / 100} كرتون</div></div></div>`).join('') || '<div class="text-xs text-purple-700">لا توجد مصاريف موزعة بعد</div>'}</div></div>` : ''}
      ${inv.status === 'CONFIRMED' && !inv.is_base ? `<div class="bg-orange-50 border border-orange-200 rounded-lg p-4 space-y-4">
        <div class="flex items-center justify-between"><h3 class="font-bold text-orange-800 flex items-center gap-2">${ic('wallet', 'w-5 h-5')}ذمة التاجر</h3>
          ${btn('secondary', 'sm', `${ic('dollar-sign', 'w-4 h-4 ml-1')}تسديد`, 'data-pay')}</div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div class="text-center p-3 bg-white rounded-lg border"><p class="text-xs text-gray-500">ذمة الدينار</p><p class="font-bold text-lg">${money(bi, 'IQD')}</p></div>
          <div class="text-center p-3 bg-white rounded-lg border border-green-200"><p class="text-xs text-green-600">ذمة الدولار</p><p class="font-bold text-lg text-green-700">${money(bu, 'USD')}</p></div>
          <div class="text-center p-3 bg-white rounded-lg border border-orange-200"><p class="text-xs text-orange-600">الإجمالي (د.ع)</p><p class="font-bold text-lg text-orange-700" data-btot>${money(Math.round(bu * S.rate + bi), 'IQD')}</p></div>
        </div></div>` : ''}
      ${inv.status === 'DRAFT' ? `<div class="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-4">
        <h3 class="font-bold text-blue-800 flex items-center gap-2">${ic('check', 'w-5 h-5')}تأكيد الفاتورة</h3>
        <p class="text-sm text-blue-700">عند التأكيد سيتم: تسجيل الذمة على المورد</p>
        ${isAdmin ? `<div class="bg-white rounded-lg border border-blue-300 p-4 space-y-3">
          <div class="flex items-center gap-2">${ic('package', 'w-5 h-5 text-green-600')}<span class="font-medium text-green-800">الخيار 1: استلام مباشر للمخزن</span></div>
          <p class="text-xs text-gray-600">البضاعة وصلت كاملة - سيتم إدخالها للمخزن فوراً</p>
          <div><label class="block text-sm font-medium text-gray-700 mb-1">اختر المخزن *</label>
            <select data-wh class="w-full px-3 py-2 border border-gray-300 rounded-lg"><option value="">-- اختر المخزن --</option>
              ${store.warehouses.map((w) => `<option value="${w.id}" ${String(w.id) === String(S.wh) ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>
          <button type="button" data-cdirect class="${btnCls('primary', 'md', 'w-full bg-green-600 hover:bg-green-700')}" ${S.wh ? '' : 'disabled'}>${ic('check', 'w-4 h-4 ml-1')}تأكيد + إدخال المخزون</button>
        </div>` : ''}
        <div class="bg-white rounded-lg border border-yellow-300 p-4 space-y-3">
          <div class="flex items-center gap-2">${ic('truck', 'w-5 h-5 text-yellow-600')}<span class="font-medium text-yellow-800">الخيار 2: انتظار الاستلام في المخزن</span></div>
          <p class="text-xs text-gray-600">البضاعة في الطريق - سيتم الاستلام لاحقاً من صفحة "استلام البضائع"</p>
          <button type="button" data-cpending class="${btnCls('secondary', 'md', 'w-full border-yellow-400 text-yellow-700 hover:bg-yellow-50')}">${ic('clock', 'w-4 h-4 ml-1')}تأكيد فقط (بدون إدخال المخزن)</button>
        </div></div>` : ''}
      <div class="flex justify-between pt-4 border-t"><div>
        ${inv.status === 'DRAFT' ? btn('danger', 'md', `${ic('trash-2', 'w-4 h-4 ml-1')}حذف المسودة`, 'data-del') : ''}
        ${inv.status === 'CONFIRMED' && isAdmin && !inv.is_base ? btn('danger', 'md', `${ic('trash-2', 'w-4 h-4 ml-1')}حذف الفاتورة (مدير)`, 'data-del') : ''}
      </div>${btn('secondary', 'md', 'إغلاق', 'data-close')}</div>`;
    bind();
  }
  function bind() {
    const q = (s) => root.querySelector(s);
    const supIn = q('[data-sup]');
    supIn.addEventListener('focus', () => { if (S.supOpen) return; S.supSearch = ''; S.supOpen = true; draw(); const el = root.querySelector('[data-sup]'); el.focus(); });
    supIn.addEventListener('input', () => {
      S.supSearch = supIn.value;
      S.supOpen = true;
      const pos = supIn.selectionStart;
      draw();
      const el = root.querySelector('[data-sup]');
      el.focus();
      try { el.setSelectionRange(pos, pos); } catch (_) { /* ignore */ }
    });
    supIn.addEventListener('blur', () => setTimeout(() => { if (S.supOpen) { S.supOpen = false; draw(); } }, 200));
    root.querySelectorAll('[data-sup-pick]').forEach((d) => d.addEventListener('mousedown', async (e) => {
      e.preventDefault();
      S.supOpen = false; S.supSearch = '';
      try {
        await api.put(`/api/purchases/${inv.id}/meta`, { supplier_id: Number(d.dataset.supPick) });
        toast('تم تغيير المورد', 'ok');
        await reload(false);
      } catch (_) { toast('فشل تغيير المورد', 'err'); draw(); }
    }));
    const rc = q('[data-rc]');
    rc.addEventListener('input', () => { S.receiptDraft = rc.value; });
    rc.addEventListener('keydown', (e) => { if (e.key === 'Enter') rc.blur(); });
    rc.addEventListener('blur', async () => {
      const cur = String(inv.receipt_code || '').trim();
      const next = S.receiptDraft.trim();
      if (next === cur) return;
      rc.disabled = true;
      try {
        await api.put(`/api/purchases/${inv.id}/meta`, { receipt_code: next }, { quiet: true });
        toast(next ? 'تم حفظ كود الاستلام' : 'تم مسح كود الاستلام', 'ok');
        await reload(false);
      } catch (_) {
        toast('فشل حفظ كود الاستلام', 'err');
        S.receiptDraft = cur;
        draw();
      }
    });
    q('[data-az]').addEventListener('click', () => { S.sortAZ = !S.sortAZ; draw(); });
    q('[data-dup]').addEventListener('click', () => {
      const rows = (inv.items || []).filter((it) => it.product_id && Number(it.qty) !== 0);
      if (!rows.length) { toast('لا توجد عناصر لنسخها', 'err'); return; }
      m.close();
      onDuplicate(inv.supplier_id, rows.map((it) => itemToRow(it, false)));
    });
    q('[data-edit]')?.addEventListener('click', () => onEdit(inv, () => reload(false)));
    const rate = q('[data-rate]');
    rate.addEventListener('input', () => {
      S.rate = Math.max(1, parseFloat(rate.value) || 1500);
      q('[data-grand]').textContent = money(Math.round(Number(inv.total_iqd || 0) + Number(inv.total_usd || 0) * S.rate), 'IQD');
      const bt = q('[data-btot]');
      if (bt) {
        const bal = inv.supplier_balance || {};
        bt.textContent = money(Math.round((Number(bal.balance_usd ?? bal.usd) || 0) * S.rate + (Number(bal.balance_iqd ?? bal.iqd) || 0)), 'IQD');
      }
    });
    q('[data-landed]')?.addEventListener('click', () => landedForm(inv, () => reload(false)));
    q('[data-pay]')?.addEventListener('click', () => { m.close(); onQuickPayment(inv); });
    const wh = q('[data-wh]');
    if (wh) wh.addEventListener('change', () => { S.wh = wh.value ? Number(wh.value) : ''; const b = q('[data-cdirect]'); if (b) b.disabled = !S.wh; });
    const confirmInv = async (direct, b) => {
      if (direct && !S.wh) { toast('يرجى اختيار المخزن للاستلام المباشر', 'err'); return; }
      busy(b, true);
      try {
        await api.post(`/api/purchases/${inv.id}/confirm`, direct ? { direct_receipt: true, warehouse_id: Number(S.wh) } : { direct_receipt: false });
        toast(direct ? 'تم تأكيد الفاتورة وإدخال المخزون' : 'تم تأكيد الفاتورة - تنتظر الاستلام في المخزن', 'ok');
        await reload(true);
      } catch (_) { busy(b, false); }
    };
    q('[data-cdirect]')?.addEventListener('click', (e) => confirmInv(true, e.currentTarget));
    q('[data-cpending]')?.addEventListener('click', (e) => confirmInv(false, e.currentTarget));
    q('[data-del]')?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      const msg = inv.status === 'CONFIRMED'
        ? '⚠️ هذه فاتورة مؤكدة!\n\nسيتم:\n- عكس حركات المخزون\n- إلغاء ذمة المورد\n- حذف جميع الدفعات المرتبطة\n\nهل أنت متأكد؟'
        : 'هل أنت متأكد من حذف هذه الفاتورة؟';
      if (!(await twConfirm(msg, { variant: 'danger', confirmText: 'حذف' }))) return;
      busy(b, true);
      try {
        await api.del(`/api/purchases/${inv.id}`);
        toast('تم حذف الفاتورة', 'ok');
        await reload(true);
      } catch (_) { busy(b, false); }
    });
    q('[data-close]').addEventListener('click', () => m.close());
  }
  draw();
  return m;
}

// توزيع مصاريف (نقل/حوالة) على بضاعة الفاتورة المستلمة — بأثر رجعي على ما بيع منها
async function landedForm(inv, after) {
  await loadBoxes();
  const active = store.boxes.filter((b) => b.active);
  const m = twModal({
    title: `توزيع مصاريف على فاتورة #${inv.invoice_number}`,
    size: 'md',
    body: `<div class="space-y-3">
      <div class="grid grid-cols-2 gap-3">
        <div><label class="block text-sm font-medium text-gray-700 mb-1">المبلغ</label><input type="text" inputmode="decimal" data-amount class="w-full px-3 py-2 border border-gray-300 rounded-lg" dir="ltr"></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">العملة</label><select data-cur class="w-full px-3 py-2 border border-gray-300 rounded-lg"><option value="IQD">دينار</option><option value="USD">دولار</option></select></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">النوع</label><select data-cat class="w-full px-3 py-2 border border-gray-300 rounded-lg"><option value="TRANSPORT">نقل</option><option value="REMITTANCE">حوالة</option><option value="OTHER">أخرى</option></select></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">التوزيع</label><select data-basis class="w-full px-3 py-2 border border-gray-300 rounded-lg"><option value="CARTONS">حسب عدد الكراتين</option><option value="VALUE">حسب قيمة البضاعة</option></select></div>
        <div class="col-span-2"><label class="block text-sm font-medium text-gray-700 mb-1">الصندوق</label><select data-box class="w-full px-3 py-2 border border-gray-300 rounded-lg">
          ${active.map((b) => `<option value="${b.id}">${esc(b.name)} (${nfmt(b.balance_iqd)} د.ع | $ ${nfmt(b.balance_usd)})</option>`).join('')}<option value="">— مدفوعة سابقاً (بلا حركة صندوق) —</option></select></div>
        <div class="col-span-2"><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظة</label><input type="text" data-note class="w-full px-3 py-2 border border-gray-300 rounded-lg"></div>
      </div>
      <p class="text-xs text-gray-500">تُضاف على كلفة بضاعة الفاتورة المستلمة، وتُصحَّح كلفة ما بيع منها بأثر رجعي.</p>
      <div class="flex justify-end gap-3 pt-3 border-t">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', 'توزيع', 'data-ok')}</div></div>`,
  });
  const q = (s) => m.body.querySelector(s);
  q('[data-cancel]').addEventListener('click', () => m.close());
  q('[data-ok]').addEventListener('click', async (e) => {
    const amount = Number(String(q('[data-amount]').value).replace(/[^\d.]/g, '')) || 0;
    if (!amount) { toast('أدخل المبلغ', 'err'); return; }
    const boxId = q('[data-box]').value;
    busy(e.currentTarget, true);
    try {
      await api.post(`/api/purchases/${inv.id}/landed`, {
        amount, currency: q('[data-cur]').value, category: q('[data-cat]').value, basis: q('[data-basis]').value, box_id: boxId ? Number(boxId) : null, no_cash: !boxId, notes: q('[data-note]').value,
      });
      toast('وُزّعت المصاريف على البضاعة', 'ok');
      m.close();
      if (after) after();
    } catch (_) { busy(e.currentTarget, false); }
  });
}

// ===== قائمة الاستلام / الكلف (طباعة) =====
export function receiptModal(invoice, onPrinted) {
  const S = { note: '', mode: 'prepare' };
  const items = (invoice.items || []).filter((it) => Number(it.qty) !== 0);
  const supplierName = invoice.supplier_name || '';
  const packOf = (it) => Number(it.pack_size) || Number(it.product_pack_size) || 1;
  const pieces = (it) => (it.is_pieces ? Math.abs(Number(it.qty) || 0) : Math.abs(Number(it.qty) || 0) * packOf(it));
  const cost = (it) => {
    const cur = it.currency === 'USD' ? 'USD' : 'IQD';
    const stored = itemPrice(it);
    const pack = packOf(it);
    return { cur, piece: it.is_pieces ? stored : stored / pack, carton: it.is_pieces ? stored * pack : stored };
  };
  const moneyP = (v, cur) => (cur === 'USD' ? `$ ${(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${Math.round(v).toLocaleString('en-US')} د.ع`);
  const fmtNum = (n) => (n % 1 === 0 ? n.toLocaleString('en-US') : (Math.round(n * 100) / 100).toLocaleString('en-US'));
  const totalPieces = items.reduce((s, it) => s + pieces(it), 0);
  const ti = Number(invoice.total_iqd) || 0;
  const tu = Number(invoice.total_usd) || 0;
  const totalText = [ti ? moneyP(ti, 'IQD') : '', tu ? moneyP(tu, 'USD') : ''].filter(Boolean).join('  +  ') || moneyP(0, 'IQD');
  const dt = dateEN(invoice.created_at);
  const print = (forceCost) => {
    const isCost = forceCost || S.mode === 'cost';
    const head = isCost
      ? '<th style="width:34%">اسم البضاعة</th><th style="width:14%;text-align:center">الكمية</th><th style="width:14%;text-align:center">عدد القطع</th><th style="width:19%;text-align:center">كلفة القطعة</th><th style="width:19%;text-align:center">كلفة الكارتون</th>'
      : '<th style="width:44%">اسم البضاعة</th><th style="width:14%;text-align:center">الكمية</th><th style="width:16%;text-align:center">عدد القطع</th><th style="width:26%;text-align:center">تم الاستلام</th>';
    const rows = items.map((it) => {
      const qtyCell = it.is_pieces ? `${Math.abs(Number(it.qty))} قطعة` : Math.abs(Number(it.qty));
      const name = `<b>${esc(it.product_name || '')}</b> <span style="color:#6b7280;font-size:12px">(${packOf(it)})</span>${it.is_pieces ? ' <span style="color:#ea580c;font-size:11px">(قطع)</span>' : ''}`;
      if (isCost) {
        const c = cost(it);
        return `<tr><td>${name}</td><td class="qty">${qtyCell}</td><td class="qty" style="color:#374151">${fmtNum(pieces(it))}</td>
          <td style="text-align:center;font-weight:bold;color:#047857">${moneyP(c.piece, c.cur)}</td><td style="text-align:center;font-weight:bold;color:#047857">${moneyP(c.carton, c.cur)}</td></tr>`;
      }
      return `<tr><td>${name}</td><td class="qty">${qtyCell}</td><td class="qty" style="color:#374151">${fmtNum(pieces(it))}</td><td style="text-align:center"><span class="chk"></span></td></tr>`;
    }).join('');
    printHtml(`<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="UTF-8"><title>قائمة ${isCost ? 'كلف' : 'استلام'} - فاتورة #${esc(invoice.invoice_number)}</title>
      <style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',Tahoma,sans-serif;padding:15px;direction:rtl;font-size:14px}
      .header{text-align:center;margin-bottom:14px;background:#f97316;color:white;padding:12px;border-radius:8px}.header h1{font-size:20px;margin-bottom:4px}.header p{font-size:12px;opacity:.9}
      .note-box{background:#fffbeb;border:2px solid #f59e0b;border-radius:8px;padding:10px 14px;margin-bottom:14px;font-size:14px;font-weight:bold;color:#92400e}
      table{width:100%;border-collapse:collapse;margin-bottom:14px}th{background:#ea580c;color:white;padding:10px 8px;text-align:right;font-size:14px}
      td{padding:10px 8px;border:1px solid #d1d5db;font-size:13px}tr:nth-child(even){background:#fff7ed}.qty{text-align:center;font-weight:bold;font-size:16px;color:#ea580c}
      .chk{width:26px;height:26px;border:2px solid #9ca3af;display:inline-block;border-radius:4px}
      .total{background:#ffedd5;padding:12px;border-radius:8px;text-align:center;font-size:16px;font-weight:bold;color:#ea580c}@media print{body{padding:5px}}</style></head><body>
      <div class="header"><h1>قائمة ${isCost ? 'كلف' : 'استلام'} - ${esc(supplierName)}</h1><p>فاتورة #${esc(invoice.invoice_number)} | ${dt} | عدد الأصناف: ${items.length}</p></div>
      ${S.note ? `<div class="note-box">📝 ملاحظة: ${esc(S.note)}</div>` : ''}
      <table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
      <div class="total">مجموع القطع: ${fmtNum(totalPieces)}${isCost ? ` &nbsp;&nbsp;|&nbsp;&nbsp; 💰 مبلغ الفاتورة: ${totalText}` : ''}</div></body></html>`);
    if (!invoice.printed_at) {
      api.post(`/api/purchases/${invoice.id}/printed`, {}, { quiet: true }).then(() => onPrinted && onPrinted(invoice.id)).catch(() => {});
      invoice.printed_at = new Date().toISOString();
    }
  };
  const p = twPlain('<div class="relative bg-white rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col" data-panel></div>', { closeOnOverlay: true });
  const panel = p.el.querySelector('[data-panel]');
  const draw = () => {
    panel.innerHTML = `<div class="flex items-center justify-between p-4 border-b">
        <h2 class="text-lg font-bold text-gray-900">قائمة ${S.mode === 'cost' ? 'كلف' : 'استلام'} - فاتورة #${invoice.invoice_number}</h2>
        <div class="flex items-center gap-2">
          <button type="button" data-pdf title="تنزيل الكلف كـ PDF (اختر «حفظ كـ PDF» في نافذة الطباعة)" class="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors">${ic('file-text')} PDF كلف</button>
          ${btn('secondary', 'sm', `${ic('printer', 'w-4 h-4 ml-1')} طباعة`, 'data-print')}
          <button type="button" data-x class="p-2 hover:bg-gray-100 rounded-lg">${ic('x', 'w-5 h-5 text-gray-500')}</button></div></div>
      <div class="px-6 pt-3"><div class="inline-flex rounded-lg border border-orange-200 bg-orange-50 p-1">
        <button type="button" data-mode="prepare" class="px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${S.mode === 'prepare' ? 'bg-orange-500 text-white shadow' : 'text-orange-700 hover:bg-orange-100'}">📋 وضع الإعداد</button>
        <button type="button" data-mode="cost" class="px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${S.mode === 'cost' ? 'bg-orange-500 text-white shadow' : 'text-orange-700 hover:bg-orange-100'}">💰 وضع الكلف</button></div></div>
      <div class="px-6 pt-3 pb-1"><div class="flex items-center gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
        <span class="text-amber-600 text-sm font-medium whitespace-nowrap">📝 ملاحظة:</span>
        <input type="text" data-note value="${esc(S.note)}" class="flex-1 bg-transparent text-sm outline-none placeholder-amber-400 text-amber-800" placeholder="أضف ملاحظة (تظهر عند الطباعة)...">
        ${S.note ? '<button type="button" data-noteclr class="text-amber-400 hover:text-amber-600 text-sm">✕</button>' : ''}</div></div>
      <div class="flex-1 overflow-auto px-6 pb-6 pt-3">
        <div class="text-center text-xs text-gray-400 mb-3">${esc(supplierName)} | ${dt} | عدد الأصناف: ${items.length}</div>
        <table class="w-full border-collapse"><thead><tr class="bg-orange-500 text-white">
          <th class="px-3 py-2.5 text-right text-sm" style="width:${S.mode === 'cost' ? '34%' : '46%'}">اسم البضاعة</th>
          <th class="px-3 py-2.5 text-center text-sm" style="width:14%">الكمية</th><th class="px-3 py-2.5 text-center text-sm" style="width:16%">عدد القطع</th>
          ${S.mode === 'cost' ? '<th class="px-3 py-2.5 text-center text-sm" style="width:18%">كلفة القطعة</th><th class="px-3 py-2.5 text-center text-sm" style="width:18%">كلفة الكارتون</th>' : '<th class="px-3 py-2.5 text-center text-sm" style="width:24%">تم الاستلام</th>'}
        </tr></thead><tbody class="divide-y">${items.map((it, i) => {
    const c = S.mode === 'cost' ? cost(it) : null;
    return `<tr class="${i % 2 === 0 ? 'bg-white' : 'bg-orange-50'}">
            <td class="px-3 py-2.5 font-medium text-sm">${esc(it.product_name)} <span class="text-gray-500 text-xs">(${packOf(it)})</span>${it.is_pieces ? '<span class="text-orange-600 text-[10px] mr-1">(قطع)</span>' : ''}</td>
            <td class="px-3 py-2.5 text-center font-bold text-orange-700 text-base">${it.is_pieces ? `${Math.abs(Number(it.qty))} قطعة` : Math.abs(Number(it.qty))}</td>
            <td class="px-3 py-2.5 text-center font-bold text-gray-700 text-sm">${fmtNum(pieces(it))}</td>
            ${c ? `<td class="px-3 py-2.5 text-center font-bold text-emerald-700 text-sm" dir="ltr">${moneyP(c.piece, c.cur)}</td><td class="px-3 py-2.5 text-center font-bold text-emerald-700 text-sm" dir="ltr">${moneyP(c.carton, c.cur)}</td>`
    : '<td class="px-3 py-2.5 text-center"><span class="inline-flex items-center justify-center w-6 h-6 border-2 border-gray-400 rounded"></span></td>'}</tr>`;
  }).join('')}</tbody></table>
        <div class="mt-3 grid grid-cols-1 ${S.mode === 'cost' ? 'sm:grid-cols-2' : ''} gap-2">
          <div class="bg-orange-50 border border-orange-200 rounded-lg py-2.5 text-center font-bold text-orange-700">مجموع القطع: ${fmtNum(totalPieces)}</div>
          ${S.mode === 'cost' ? `<div class="bg-emerald-50 border border-emerald-200 rounded-lg py-2.5 text-center font-bold text-emerald-700">💰 مبلغ الفاتورة: <span dir="ltr">${totalText}</span></div>` : ''}
        </div></div>`;
    panel.querySelector('[data-pdf]').addEventListener('click', () => print(true));
    panel.querySelector('[data-print]').addEventListener('click', () => print(false));
    panel.querySelector('[data-x]').addEventListener('click', () => p.close());
    panel.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { S.mode = b.dataset.mode; draw(); }));
    const n = panel.querySelector('[data-note]');
    n.addEventListener('input', () => {
      S.note = n.value;
      const has = !!panel.querySelector('[data-noteclr]');
      if (!!S.note !== has) { const pos = n.selectionStart; draw(); const nn = panel.querySelector('[data-note]'); nn.focus(); try { nn.setSelectionRange(pos, pos); } catch (_) { /* ignore */ } }
    });
    panel.querySelector('[data-noteclr]')?.addEventListener('click', () => { S.note = ''; draw(); });
  };
  draw();
  return p;
}
