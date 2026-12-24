// © 2026 Lava Tools — MIT License (see LICENSE)
// المورد: نافذة الإضافة/التعديل + نافذة التفاصيل (فواتير الشراء والحركات المالية) — مثل البرنامج الحالي
import { api } from '../api.js';
import { esc, toast } from '../ui.js';
import { twModal, btn, busy } from '../tw.js';
import {
  ic, money, badge, empty, spinner, store, balanceOf, dateEN, timeEN,
} from './util.js';

// إضافة / تعديل مورد
export function supplierModal(supplier, onSaved) {
  const active = store.boxes.filter((a) => a.active);
  const firstActive = active[0] ? active[0].id : '';
  const v = supplier ? {
    code: supplier.supplier_code || supplier.code || '',
    name: supplier.name || '',
    phone: supplier.phone || '',
    box: supplier.default_box_id || firstActive,
    exempt: !!supplier.transport_exempt,
    disc: Number(supplier.auto_discount_pct) > 0 ? String(Number(supplier.auto_discount_pct)) : '',
  } : {
    code: '', name: '', phone: '', box: firstActive, exempt: false, disc: '',
  };
  const m = twModal({
    title: supplier ? 'تعديل المورد' : 'إضافة مورد',
    body: `<form class="space-y-4" data-f>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">كود المورد *</label>
        <input type="text" data-code value="${esc(v.code)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="مثال: SUP-001"></div>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">اسم المورد *</label>
        <input type="text" data-name value="${esc(v.name)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg"></div>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">رقم الهاتف</label>
        <input type="text" data-phone value="${esc(v.phone)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" dir="ltr"></div>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">صندوق الدفع الافتراضي</label>
        <select data-box class="w-full px-3 py-2 border border-gray-300 rounded-lg">
          <option value="">-- بدون (يختار يدوياً) --</option>
          ${active.map((a) => `<option value="${a.id}" ${String(a.id) === String(v.box) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
          ${v.box && !active.some((a) => String(a.id) === String(v.box)) ? `<option value="${esc(v.box)}" selected>${esc((supplier && supplier.box_name) || `صندوق #${v.box}`)}</option>` : ''}
        </select>
        <p class="text-xs text-gray-400 mt-1">يتم اختياره تلقائياً عند التسديد</p></div>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">🏷️ خصم تلقائي %</label>
        <input type="number" min="0" max="100" step="any" dir="ltr" data-disc value="${esc(v.disc)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="0">
        <p class="text-xs text-gray-400 mt-1">ينكتب تلقائياً بعمود «خصم %» لكل مادة بفاتورة الشراء — وتگدر تغيّره لأي سطر</p></div>
      <label class="flex items-center gap-2 p-2 rounded-lg bg-green-50 border border-green-200 cursor-pointer">
        <input type="checkbox" data-exempt class="w-4 h-4" ${v.exempt ? 'checked' : ''}>
        <span class="text-sm font-medium text-green-800">🚚 استثناء من النقل (جميع فواتير هذا المورد تُعتبر توصيل مجاني)</span></label>
      <div class="flex justify-end gap-3 pt-4">
        ${btn('secondary', 'md', 'إلغاء', 'data-cancel')}
        <button type="submit" class="inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed bg-primary-600 text-white hover:bg-primary-700 focus:ring-primary-500 px-4 py-2 text-sm" data-save>${supplier ? 'تحديث' : 'إضافة'}</button>
      </div></form>`,
  });
  const q = (s) => m.body.querySelector(s);
  q('[data-cancel]').addEventListener('click', () => m.close());
  q('[data-f]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = q('[data-code]').value.trim();
    const name = q('[data-name]').value.trim();
    if (!code || !name) { toast('يرجى ملء الحقول المطلوبة', 'err'); return; }
    const data = {
      code, name, phone: q('[data-phone]').value.trim() || null, default_box_id: q('[data-box]').value || null,
      auto_discount_pct: Math.min(100, Math.max(0, Number(q('[data-disc]').value) || 0)), transport_exempt: q('[data-exempt]').checked,
    };
    const b = q('[data-save]');
    busy(b, true);
    try {
      if (supplier) { await api.put(`/api/suppliers/${supplier.id}`, data); toast('تم تحديث المورد', 'ok'); } else { await api.post('/api/suppliers', data); toast('تم إضافة المورد', 'ok'); }
      m.close();
      if (onSaved) onSaved();
    } catch (_) { busy(b, false); }
  });
  return m;
}

const PAGE = 10;
function pager(page, total, attr) {
  const pages = Math.ceil(total / PAGE);
  if (pages <= 1) return '';
  return `<div class="flex items-center justify-between mt-3 px-1"><span class="text-xs text-gray-500">صفحة ${page} من ${pages}</span>
    <div class="flex gap-1"><button type="button" ${attr}="${page - 1}" ${page === 1 ? 'disabled' : ''} class="px-3 py-1 text-xs bg-gray-100 hover:bg-gray-200 rounded disabled:opacity-40">السابق</button>
    <button type="button" ${attr}="${page + 1}" ${page >= pages ? 'disabled' : ''} class="px-3 py-1 text-xs bg-gray-100 hover:bg-gray-200 rounded disabled:opacity-40">التالي</button></div></div>`;
}

// تفاصيل المورد: فواتير الشراء + الحركات المالية
export function supplierDetailsModal(supplier, { onViewInvoice, onQuickPayment } = {}) {
  const bal = balanceOf(supplier.id);
  const S = {
    tab: 'invoices', invoices: null, tx: null, ip: 1, tp: 1,
  };
  const m = twModal({ title: `تفاصيل المورد: ${supplier.name}`, size: '2xl', body: '<div class="space-y-5" data-root></div>' });
  const root = m.body.querySelector('[data-root]');
  const statusBadge = (s) => (s === 'CONFIRMED' ? badge('مؤكدة', 'success') : s === 'DRAFT' ? badge('مسودة') : s === 'CANCELLED' ? badge('ملغية', 'danger') : badge(s));
  const payBadge = (s) => (s === 'PAID' ? badge('مسددة', 'success') : s === 'PARTIAL' ? badge('جزئي', 'warning') : s === 'UNPAID' ? badge('غير مسددة', 'danger') : badge(s));
  const draw = () => {
    const tabCls = (t) => `flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg text-sm font-medium transition-colors ${S.tab === t ? 'bg-blue-50 text-blue-700 border border-blue-200 border-b-0' : 'text-gray-500 hover:text-gray-700'}`;
    let body = '';
    if (S.tab === 'invoices') {
      if (!S.invoices) body = spinner();
      else if (!S.invoices.length) body = empty('لا توجد فواتير لهذا المورد');
      else {
        const inv = S.invoices;
        const unpaid = inv.filter((x) => x.payment_status !== 'PAID').length;
        const paged = inv.slice((S.ip - 1) * PAGE, S.ip * PAGE);
        const tI = inv.reduce((s, x) => s + (Number(x.total_iqd) || 0), 0);
        const tU = inv.reduce((s, x) => s + (Number(x.total_usd) || 0), 0);
        body = `<div><div class="grid grid-cols-3 gap-3 mb-4">
            <div class="bg-blue-50 border border-blue-200 rounded-lg p-2.5 text-center"><p class="text-xs text-blue-600">إجمالي الفواتير</p><p class="font-bold text-blue-700">${inv.length}</p></div>
            <div class="bg-red-50 border border-red-200 rounded-lg p-2.5 text-center"><p class="text-xs text-red-600">غير مسددة / جزئي</p><p class="font-bold text-red-700">${unpaid}</p></div>
            <div class="bg-green-50 border border-green-200 rounded-lg p-2.5 text-center"><p class="text-xs text-green-600">مسددة بالكامل</p><p class="font-bold text-green-700">${inv.length - unpaid}</p></div></div>
          <div class="overflow-x-auto border border-gray-200 rounded-lg"><table class="w-full">
            <thead class="bg-gray-50 border-b border-gray-200"><tr>
              ${['رقم الفاتورة', 'التاريخ', 'المبلغ (د.ع)', 'المبلغ ($)', 'الحالة', 'التسديد', 'المخزن'].map((h) => `<th class="px-3 py-2.5 text-right text-xs font-medium text-gray-600">${h}</th>`).join('')}
              <th class="px-3 py-2.5 text-center text-xs font-medium text-gray-600">إجراءات</th></tr></thead>
            <tbody class="divide-y divide-gray-100">${paged.map((x) => `<tr class="hover:bg-gray-50 transition-colors">
              <td class="px-3 py-2.5 text-sm font-medium"><span class="font-mono" dir="ltr">#${x.invoice_number}</span></td>
              <td class="px-3 py-2.5 text-sm text-gray-600" dir="ltr">${dateEN(x.created_at)}</td>
              <td class="px-3 py-2.5 text-sm font-semibold">${Number(x.total_iqd) ? money(x.total_iqd, 'IQD') : '-'}</td>
              <td class="px-3 py-2.5 text-sm font-semibold text-green-700" dir="ltr">${Number(x.total_usd) ? money(x.total_usd, 'USD') : '-'}</td>
              <td class="px-3 py-2.5">${statusBadge(x.status)}</td><td class="px-3 py-2.5">${payBadge(x.payment_status)}</td>
              <td class="px-3 py-2.5 text-sm text-gray-500">${esc(x.warehouse_name || '-')}</td>
              <td class="px-3 py-2.5"><div class="flex items-center justify-center gap-1">
                ${onViewInvoice ? `<button type="button" data-view="${x.id}" class="p-1.5 text-blue-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg" title="عرض التفاصيل">${ic('eye')}</button>` : ''}
                ${onQuickPayment && x.payment_status !== 'PAID' && x.status === 'CONFIRMED' ? `<button type="button" data-pay="${x.id}" class="p-1.5 text-green-500 hover:text-green-700 hover:bg-green-50 rounded-lg" title="تسديد">${ic('dollar-sign')}</button>` : ''}
              </div></td></tr>`).join('')}</tbody>
            <tfoot class="bg-blue-50 border-t-2 border-blue-200"><tr class="font-bold">
              <td class="px-3 py-2.5 text-xs text-blue-900" colspan="2">الإجمالي (${inv.length} فاتورة)</td>
              <td class="px-3 py-2.5 text-sm text-blue-900">${money(tI, 'IQD')}</td><td class="px-3 py-2.5 text-sm text-green-700" dir="ltr">${money(tU, 'USD')}</td>
              <td class="px-3 py-2.5" colspan="4"></td></tr></tfoot></table></div>
          ${pager(S.ip, inv.length, 'data-ipg')}</div>`;
      }
    } else if (!S.tx) body = spinner();
    else if (!S.tx.length) body = empty('لا توجد حركات مالية لهذا المورد');
    else {
      const paged = S.tx.slice((S.tp - 1) * PAGE, S.tp * PAGE);
      body = `<div><div class="overflow-x-auto border border-gray-200 rounded-lg"><table class="w-full">
          <thead class="bg-gray-50 border-b border-gray-200"><tr>${['النوع', 'المرجع', 'التاريخ', 'المبلغ (د.ع)', 'المبلغ ($)', 'الوصف'].map((h) => `<th class="px-3 py-2.5 text-right text-xs font-medium text-gray-600">${h}</th>`).join('')}</tr></thead>
          <tbody class="divide-y divide-gray-100">${paged.map((t) => {
    const isInv = t.type === 'invoice';
    const isDisc = t.type === 'DISCOUNT' || (t.description && String(t.description).includes('سماح'));
    const kind = isInv ? `<span class="inline-flex items-center gap-1 text-xs font-medium text-red-600 bg-red-50 px-2 py-1 rounded-full">${ic('arrow-up-circle', 'w-3.5 h-3.5')}فاتورة</span>`
      : isDisc ? `<span class="inline-flex items-center gap-1 text-xs font-medium text-purple-600 bg-purple-50 px-2 py-1 rounded-full">${ic('alert-circle', 'w-3.5 h-3.5')}سماح</span>`
        : `<span class="inline-flex items-center gap-1 text-xs font-medium text-green-600 bg-green-50 px-2 py-1 rounded-full">${ic('arrow-down-circle', 'w-3.5 h-3.5')}تسديد</span>`;
    const cls = isInv ? 'text-red-600' : 'text-green-600';
    return `<tr class="hover:bg-gray-50 transition-colors"><td class="px-3 py-2.5">${kind}</td>
              <td class="px-3 py-2.5 text-sm font-mono text-gray-700">${esc(t.reference || '-')}</td>
              <td class="px-3 py-2.5 text-sm text-gray-600" dir="ltr">${t.date ? `${dateEN(t.date)} ${timeEN(t.date)}` : '-'}</td>
              <td class="px-3 py-2.5 text-sm font-semibold ${cls}">${t.amount_iqd ? money(t.amount_iqd, 'IQD') : '-'}</td>
              <td class="px-3 py-2.5 text-sm font-semibold ${cls}">${t.amount_usd ? money(t.amount_usd, 'USD') : '-'}</td>
              <td class="px-3 py-2.5 text-sm text-gray-500 max-w-[200px]"><span class="truncate block" title="${esc(t.description || '')}">${esc(t.description || '-')}</span></td></tr>`;
  }).join('')}</tbody></table></div>${pager(S.tp, S.tx.length, 'data-tpg')}</div>`;
    }
    const bi = Number(bal.balance_iqd) || 0;
    const bu = Number(bal.balance_usd) || 0;
    root.innerHTML = `<div class="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div class="bg-gray-50 rounded-lg p-3 text-center"><p class="text-xs text-gray-500 mb-1">كود المورد</p><p class="font-bold text-gray-800 font-mono">${esc(supplier.supplier_code || supplier.code || '')}</p></div>
        <div class="bg-gray-50 rounded-lg p-3 text-center"><p class="text-xs text-gray-500 mb-1">الهاتف</p><p class="font-bold text-gray-800">${esc(supplier.phone || '-')}</p></div>
        <div class="rounded-lg p-3 text-center ${bi > 0 ? 'bg-red-50 border border-red-200' : 'bg-green-50 border border-green-200'}"><p class="text-xs text-gray-500 mb-1">ذمة الدينار</p><p class="font-bold ${bi > 0 ? 'text-red-700' : 'text-green-700'}">${money(bi, 'IQD')}</p></div>
        <div class="rounded-lg p-3 text-center ${bu > 0 ? 'bg-red-50 border border-red-200' : 'bg-green-50 border border-green-200'}"><p class="text-xs text-gray-500 mb-1">ذمة الدولار</p><p class="font-bold ${bu > 0 ? 'text-red-700' : 'text-green-700'}">${money(bu, 'USD')}</p></div></div>
      <div class="flex gap-2 border-b border-gray-200 pb-2">
        <button type="button" data-st="invoices" class="${tabCls('invoices')}">${ic('file-text')}فواتير الشراء (${S.invoices ? S.invoices.length : 0})</button>
        <button type="button" data-st="transactions" class="${tabCls('transactions')}">${ic('wallet')}الحركات المالية (${S.tx ? S.tx.length : '..'})</button></div>
      ${body}`;
    root.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.st; load(); }));
    root.querySelectorAll('[data-ipg]').forEach((b) => b.addEventListener('click', () => { S.ip = Number(b.dataset.ipg); draw(); }));
    root.querySelectorAll('[data-tpg]').forEach((b) => b.addEventListener('click', () => { S.tp = Number(b.dataset.tpg); draw(); }));
    root.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => onViewInvoice(S.invoices.find((x) => x.id === Number(b.dataset.view)))));
    root.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => onQuickPayment(S.invoices.find((x) => x.id === Number(b.dataset.pay)))));
  };
  const load = async () => {
    draw();
    try {
      if (S.tab === 'invoices' && !S.invoices) {
        const d = await api.get(`/api/purchases?supplier_id=${supplier.id}&limit=200`);
        S.invoices = d.rows;
        draw();
      } else if (S.tab === 'transactions' && !S.tx) {
        S.tx = (await api.get(`/api/suppliers/${supplier.id}/transactions`)).rows.slice(0, 200);
        draw();
      }
    } catch (_) { /* يبقى فارغاً */ }
  };
  load();
  return m;
}
