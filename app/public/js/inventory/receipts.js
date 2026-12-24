// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويب «استلام البضائع» مثل البرنامج الحالي: الفواتير المؤكدة بانتظار الاستلام (أو النقل)، نافذة الاستلام الجزئي/الكامل،
// تاريخ الاستلامات مع الحذف، مصروف النقل / التوصيل المجاني، الترحيل الإجباري، وطباعة كشف الاستلام
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import {
  twModal, twConfirm, btn, busy,
} from '../tw.js';
import {
  esc, ic, badge, spinner, selectField, fmtNum, fmtDateTime, fmtDay, todayISO, digits, receiptStatusBadge, printWindow,
} from './kit.js';

const TRANSPORT_PER_CARTON = 1000;
let boxesCache = null;
async function loadBoxes() {
  if (!boxesCache) boxesCache = (await api.get('/api/inventory/boxes', { quiet: true })).rows;
  return boxesCache;
}
async function activeWarehouses(list) {
  const rows = list && list.length ? list : (await api.get('/api/warehouses')).rows;
  return rows.filter((w) => w.active !== 0 && w.active !== false);
}

// «استلام»: النقل مسجّل/مجاني/معفى ⇒ نافذة الاستلام مباشرة، وإلا تحذير النقل
export async function handleOpenReceipt(inv, env) {
  if (inv.has_transport_expense === true) { openReceiptModal(inv, env); return; }
  openTransportWarn(inv, env);
}

// للصفحات الأخرى: نافذة الاستلام لفاتورة برقمها (بعد تحذير النقل إن لزم)
export async function receiveDialog(invoiceId, after) {
  const { rows } = await api.get(`/api/inventory/receipts/pending${qs({ id: invoiceId })}`);
  if (!rows.length) { toast('الفاتورة غير مؤكدة', 'err'); return; }
  handleOpenReceipt(rows[0], { warehouses: null, refresh: () => { if (after) after(); } });
}

// ===== نافذة الاستلام =====
export async function openReceiptModal(inv, env) {
  const whs = await activeWarehouses(env.warehouses);
  const mainWh = whs.find((w) => w.is_default) || whs[0];
  const target = whs.find((w) => Number(w.id) === Number(inv.target_warehouse_id));
  const st = { wid: (target || mainWh)?.id ?? '', qty: {} };
  const body = document.createElement('div');
  body.className = 'space-y-4';
  body.innerHTML = `<div class="bg-gray-50 rounded-lg p-4 flex items-center justify-between">
      <div><p class="text-sm text-gray-500">المورد</p><p class="font-bold">${esc(inv.supplier_name)}</p></div>
      <div><p class="text-sm text-gray-500">تاريخ التأكيد</p><p class="font-medium">${esc(fmtDateTime(inv.confirmed_at))}</p></div>
      <div><p class="text-sm text-gray-500">حالة الاستلام</p>${receiptStatusBadge(inv.receipt_status)}</div>
    </div>
    ${selectField({ label: 'المستودع *', attrs: 'data-wh', options: [{ value: '', label: '-- اختر المستودع --' }, ...whs.map((w) => ({ value: w.id, label: `${w.name} ${w.is_default ? '(رئيسي)' : ''}` }))], value: st.wid })}
    <div><label class="block text-sm font-medium text-gray-700 mb-2">الكميات المستلمة</label>
      <div class="border rounded-lg max-h-64 overflow-auto"><table class="w-full min-w-[500px]">
        <thead class="bg-gray-50 sticky top-0"><tr class="text-xs text-gray-500"><th class="text-right px-4 py-2">المنتج</th><th class="text-center px-4 py-2">النوع</th><th class="text-center px-4 py-2">متبقي</th><th class="text-center px-4 py-2">استلام</th></tr></thead>
        <tbody>${inv.items.map((it) => `<tr class="border-t">
          <td class="px-4 py-2"><div class="font-medium text-sm">${esc(it.product_name)}</div><div class="text-xs text-gray-500">${esc(it.product_sku)}</div></td>
          <td class="text-center px-4 py-2">${typeChip(it)}</td>
          <td class="text-center px-4 py-2 text-red-600 font-medium">${it.qty_remaining}</td>
          <td class="text-center px-4 py-2">${it.qty_remaining > 0 ? `<div class="flex items-center justify-center gap-1">
              <input type="number" max="${it.qty_remaining}" data-item="${it.id}" class="w-20 px-2 py-1 border rounded text-center" dir="ltr">
              <button type="button" data-all="${it.id}" class="px-2 py-1 text-xs bg-blue-100 text-blue-700 rounded hover:bg-blue-200 whitespace-nowrap">الكل</button></div>`
    : '<button type="button" data-undo class="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold bg-red-50 text-red-600 hover:bg-red-100 transition-colors cursor-pointer">↩ تراجع</button>'}</td></tr>`).join('')}</tbody>
      </table></div></div>
    <div class="flex gap-2">${btn('secondary', 'sm', 'استلام الكل', 'data-fillall')}${btn('secondary', 'sm', 'مسح', 'data-clearall')}</div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">تاريخ استلام الفاتورة</label><input type="date" data-date value="${todayISO()}" max="${todayISO()}" class="w-full px-3 py-2 border rounded-lg"></div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظات</label><input type="text" data-note class="w-full px-3 py-2 border rounded-lg" placeholder="ملاحظات إضافية..."></div>
    <div class="flex justify-end gap-3 pt-4 border-t">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', `${ic('check', 'w-4 h-4 ml-1')}تأكيد الاستلام`, 'data-save disabled')}</div>`;
  const m = twModal({ title: `استلام بضائع - فاتورة #${inv.invoice_number}`, body });
  const save = body.querySelector('[data-save]');
  const sync = () => {
    body.querySelectorAll('[data-item]').forEach((i) => { i.value = st.qty[i.dataset.item] ? String(st.qty[i.dataset.item]) : ''; });
    save.disabled = !st.wid || Object.values(st.qty).every((v) => !v);
  };
  body.querySelectorAll('[data-item]').forEach((i) => i.addEventListener('input', () => {
    const it = inv.items.find((x) => String(x.id) === i.dataset.item);
    const v = Math.min(Number(i.value) || 0, it.qty_remaining);
    st.qty[i.dataset.item] = v;
    if (Number(i.value) > it.qty_remaining) i.value = String(v);
    save.disabled = !st.wid || Object.values(st.qty).every((x) => !x);
  }));
  body.querySelectorAll('[data-all]').forEach((b) => b.addEventListener('click', () => {
    const it = inv.items.find((x) => String(x.id) === b.dataset.all);
    st.qty[b.dataset.all] = it.qty_remaining; sync();
  }));
  body.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', () => { m.close(); openHistory(inv, env); }));
  body.querySelector('[data-fillall]').addEventListener('click', () => { inv.items.forEach((it) => { st.qty[it.id] = it.qty_remaining; }); sync(); });
  body.querySelector('[data-clearall]').addEventListener('click', () => { st.qty = {}; sync(); });
  body.querySelector('[data-wh]').addEventListener('change', (e) => { st.wid = Number(e.target.value) || ''; sync(); });
  body.querySelector('[data-cancel]').addEventListener('click', () => m.close());
  save.addEventListener('click', async () => {
    if (!st.wid) { toast('يرجى اختيار المستودع', 'err'); return; }
    const items = inv.items.filter((it) => (st.qty[it.id] || 0) > 0).map((it) => ({ purchase_invoice_item_id: it.id, product_id: it.product_id, qty_received: st.qty[it.id] }));
    if (!items.length) { toast('يرجى تحديد كمية واحدة على الأقل', 'err'); return; }
    const date = body.querySelector('[data-date]').value;
    busy(save, true);
    try {
      await api.post('/api/inventory/receipts', {
        purchase_invoice_id: inv.id, warehouse_id: st.wid, items, note: body.querySelector('[data-note]').value.trim() || undefined, received_at: date && date !== todayISO() ? date : undefined,
      });
      toast('تم تسجيل الاستلام بنجاح', 'ok');
      m.close();
      env.refresh();
    } catch (_) {
      busy(save, false);
    }
  });
  sync();
}

const typeChip = (it) => `<span class="inline-block px-2 py-0.5 rounded text-xs font-bold ${it.is_piece_purchase ? 'bg-orange-100 text-orange-700 border border-orange-300' : 'bg-blue-50 text-blue-600 border border-blue-200'}">${it.is_piece_purchase ? 'قطعة' : 'كرتون'}</span>`;

// ===== تاريخ الاستلامات (مع الحذف = التراجع) =====
export function openHistory(inv, env) {
  const manage = env.can ? env.can('inventory.manage') : true;
  const m = twModal({ title: `تاريخ الاستلامات - فاتورة #${inv.invoice_number}`, body: `<div class="text-center py-8">${spinner('lg')}<p class="mt-4 text-gray-500">جاري التحميل...</p></div>` });
  const load = async () => {
    let rows;
    try { rows = await api.get(`/api/inventory/receipts/history/${inv.id}`, { quiet: true }); } catch (e) { toast(e.message || 'فشل في جلب التاريخ', 'err'); rows = []; }
    if (!rows.length) { m.body.innerHTML = `<div class="text-center py-8">${ic('history', 'w-12 h-12 text-gray-300 mx-auto mb-3')}<p class="text-gray-500">لا يوجد تاريخ استلامات</p></div>`; return; }
    m.body.innerHTML = `<div class="space-y-4 max-h-96 overflow-y-auto">${rows.map((r) => `<div class="border rounded-lg p-4">
      <div class="flex items-center justify-between mb-3"><div class="flex items-center gap-3"><div class="bg-green-100 p-2 rounded-lg">${ic('package', 'w-5 h-5 text-green-600')}</div>
        <div><p class="font-medium">${esc(r.warehouse_name)}</p><p class="text-xs text-gray-500">${esc(fmtDateTime(r.received_at))}</p></div></div>
        <div class="flex items-center gap-2">${badge(`${esc(r.total_qty_received)} وحدة`, 'success')}${manage ? btn('danger', 'sm', ic('x', 'w-4 h-4'), `data-del="${r.id}" title="حذف الاستلام"`) : ''}</div></div>
      <div class="bg-gray-50 rounded p-2 text-sm">${(r.items || []).map((it) => `<div class="flex justify-between py-1"><span>${esc(it.product_name)}</span><span class="font-medium">${esc(it.qty_received)}</span></div>`).join('')}</div>
      ${r.note ? `<p class="text-sm text-gray-500 mt-2">📝 ${esc(r.note)}</p>` : ''}</div>`).join('')}</div>`;
    m.body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await twConfirm('هل أنت متأكد من حذف هذا الاستلام؟ سيتم إرجاع الكميات من المخزون.', { variant: 'danger', title: 'حذف الاستلام', confirmText: 'حذف' }))) return;
      busy(b, true);
      try {
        await api.del(`/api/inventory/receipts/${b.dataset.del}`);
        toast('تم حذف الاستلام', 'ok');
        load();
        env.refresh();
      } catch (_) { busy(b, false); }
    }));
  };
  load();
}

// ===== تحذير مصروف النقل =====
function openTransportWarn(inv, env) {
  const yn = (v) => (v === undefined ? '❔ غير معروف' : v ? '✅ نعم' : '❌ لا');
  const body = document.createElement('div');
  body.className = 'space-y-4 p-2';
  body.innerHTML = `<div class="bg-yellow-50 border border-yellow-300 rounded-lg p-4 text-sm">
      <p class="font-medium text-yellow-900 mb-2">فاتورة <span class="font-bold" dir="ltr">#${esc(inv.invoice_number)}</span> لا يوجد لها مصروف نقل مسجّل.</p>
      <p class="text-yellow-800">تريد المتابعة للاستلام بدون تسجيل نقل؟</p></div>
    <div class="bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs space-y-1">
      <div class="flex justify-between"><span>مصروف نقل مسجّل:</span><span class="font-medium">${yn(inv.has_transport_expense)}</span></div>
      <div class="flex justify-between"><span>معلّمة توصيل مجاني:</span><span class="font-medium">${yn(inv.transport_free)}</span></div>
      <div class="flex justify-between"><span>المورد معفى:</span><span class="font-medium">${yn(inv.supplier_transport_exempt)}</span></div></div>
    <div class="flex gap-2 justify-end flex-wrap">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}
      ${btn('secondary', 'md', `${ic('truck', 'w-4 h-4 ml-1')}تسجيل نقل`, 'data-tr', '!bg-red-100 !text-red-700 !border-red-300 hover:!bg-red-200')}
      ${btn('success', 'md', '🚚 توصيل مجاني', 'data-free')}${btn('primary', 'md', 'متابعة بدون نقل', 'data-go')}</div>`;
  const m = twModal({ title: '⚠️ تحذير', body });
  body.querySelector('[data-cancel]').addEventListener('click', () => m.close());
  body.querySelector('[data-tr]').addEventListener('click', () => { m.close(); openTransport(inv, env); });
  body.querySelector('[data-free]').addEventListener('click', () => { m.close(); openFreeConfirm(inv, env); });
  body.querySelector('[data-go]').addEventListener('click', () => { m.close(); openReceiptModal(inv, env); });
}

function openFreeConfirm(inv, env) {
  const body = document.createElement('div');
  body.className = 'space-y-4 p-2';
  body.innerHTML = `<div class="bg-green-50 border border-green-300 rounded-lg p-4 text-sm"><p class="text-green-900">متأكد تريد تعليم فاتورة <span class="font-bold" dir="ltr">#${esc(inv.invoice_number)}</span> (${esc(inv.supplier_name)}) كـ <span class="font-bold">توصيل مجاني</span> بدون تسجيل مصروف نقل؟</p></div>
    <div class="flex gap-2 justify-end">${btn('secondary', 'md', 'تراجع', 'data-cancel')}${btn('success', 'md', '✅ تأكيد', 'data-ok')}</div>`;
  const m = twModal({ title: '🚚 تأكيد توصيل مجاني', body });
  body.querySelector('[data-cancel]').addEventListener('click', () => m.close());
  body.querySelector('[data-ok]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true);
    try {
      await api.post(`/api/inventory/receipts/invoice/${inv.id}/transport-free`, { free: true });
      toast('تم تعليم الفاتورة كتوصيل مجاني', 'ok');
      m.close();
      env.refresh();
      openReceiptModal({ ...inv, transport_free: true, has_transport_expense: true }, env);
    } catch (_) { busy(b, false); }
  });
}

// ===== مصروف نقل الفاتورة =====
export async function openTransport(inv, env) {
  let boxes = [];
  try { boxes = await loadBoxes(); } catch (_) { boxes = []; }
  const primary = boxes.find((a) => a.is_primary) || boxes[0];
  const st = {
    free: false, amount: '', cartons: '', box: primary?.id || '', note: `نقل فاتورة #${inv.invoice_number} - ${inv.supplier_name}`,
  };
  const body = document.createElement('div');
  body.className = 'space-y-4 p-2';
  body.innerHTML = `<label class="flex items-center gap-2 p-2 rounded-lg bg-green-50 border border-green-200 cursor-pointer"><input type="checkbox" data-free class="w-4 h-4"><span class="text-sm font-medium text-green-800">🚚 توصيل مجاني (بدون تسجيل مصروف)</span></label>
    <div class="grid grid-cols-2 gap-3" data-grid>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">المبلغ (د.ع)</label><input type="text" inputmode="numeric" data-amount class="w-full border rounded-lg px-3 py-2" placeholder="مبلغ النقل" autofocus></div>
      <div><label class="block text-sm font-medium text-gray-700 mb-1">عدد الكراتين</label><input type="number" min="0" data-cartons class="w-full border rounded-lg px-3 py-2" placeholder="عدد الكراتين"></div>
    </div>
    <div data-ind></div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">الصندوق</label><select data-box class="w-full border rounded-lg px-3 py-2">${boxes.map((a) => `<option value="${a.id}" ${String(a.id) === String(st.box) ? 'selected' : ''}>${esc(a.name)} ${a.is_primary ? '⭐' : ''}</option>`).join('')}</select></div>
    <div><label class="block text-sm font-medium text-gray-700 mb-1">الملاحظة</label><input type="text" data-note class="w-full border rounded-lg px-3 py-2" value="${esc(st.note)}"></div>
    <div class="flex gap-2 justify-end pt-2">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', 'حفظ', 'data-save')}</div>`;
  const m = twModal({ title: `مصروف نقل - فاتورة #${inv.invoice_number}`, body });
  const $ = (s) => body.querySelector(s);
  const save = $('[data-save]');
  const indicator = () => {
    const a = Number(st.amount); const c = Number(st.cartons);
    if (!st.amount || !st.cartons || !(c > 0)) return '';
    const diff = a - c * TRANSPORT_PER_CARTON;
    if (diff === 0) return '<div class="text-center py-2 rounded-lg bg-gray-100 text-gray-700 font-medium">⚖️ الوضع متعادل</div>';
    if (diff < 0) return '<div class="text-center py-2 rounded-lg bg-green-100 text-green-700 font-bold">⬆️ وضع ايجابي</div>';
    return '<div class="text-center py-2 rounded-lg bg-red-100 text-red-700 font-bold">⬇️ وضع سلبي</div>';
  };
  const paint = () => {
    $('[data-grid]').classList.toggle('opacity-50', st.free);
    $('[data-grid]').classList.toggle('pointer-events-none', st.free);
    $('[data-ind]').innerHTML = indicator();
    save.disabled = !st.free && (!st.amount || !st.box || !st.note.trim());
  };
  $('[data-free]').addEventListener('change', (e) => { st.free = e.target.checked; paint(); });
  $('[data-amount]').addEventListener('input', (e) => {
    st.amount = digits(e.target.value);
    e.target.value = st.amount ? Number(st.amount).toLocaleString('en-US') : '';
    paint();
  });
  $('[data-cartons]').addEventListener('input', (e) => { st.cartons = e.target.value; paint(); });
  $('[data-box]').addEventListener('change', (e) => { st.box = Number(e.target.value) || ''; paint(); });
  $('[data-note]').addEventListener('input', (e) => { st.note = e.target.value; paint(); });
  $('[data-cancel]').addEventListener('click', () => m.close());
  save.addEventListener('click', async () => {
    busy(save, true);
    try {
      if (st.free) {
        await api.post(`/api/inventory/receipts/invoice/${inv.id}/transport-free`, { free: true });
        toast('تم تعليم الفاتورة كتوصيل مجاني', 'ok');
      } else {
        const cartons = Number(st.cartons) || 0;
        const diff = cartons > 0 ? Number(st.amount) - cartons * TRANSPORT_PER_CARTON : null;
        const status = diff === null ? '' : diff === 0 ? 'متعادل' : diff < 0 ? 'ايجابي' : 'سلبي';
        const meta = cartons > 0 ? ` | كراتين:${cartons} | فرق:${diff} | ${status}` : '';
        await api.post(`/api/inventory/receipts/invoice/${inv.id}/transport`, {
          amount: Number(st.amount), cartons, box_id: st.box, note: st.note.trim() + meta,
        });
        toast('تم تسجيل مصروف النقل', 'ok');
      }
      m.close();
      env.refresh();
    } catch (_) {
      busy(save, false);
    }
  });
  paint();
}

// ===== كشف استلام الفاتورة — الأصناف مع الكمية المتبقية وخانة تأشير واسعة =====
export function printReceiptSheet(inv, onPrinted) {
  const win = printWindow(`<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="UTF-8"><title>كشف استلام - فاتورة #${esc(inv.invoice_number)}</title>
    <style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',Tahoma,sans-serif;padding:15px;direction:rtl;font-size:14px}
    .header{text-align:center;margin-bottom:14px;background:#2563eb;color:white;padding:12px;border-radius:8px}.header h1{font-size:20px;margin-bottom:4px}.header p{font-size:12px;opacity:0.95}
    table{width:100%;border-collapse:collapse;margin-bottom:14px}th{background:#1d4ed8;color:white;padding:10px 8px;text-align:right;font-size:14px}
    td{padding:10px 8px;border:1px solid #d1d5db;font-size:13px}tr:nth-child(even){background:#eff6ff}tr.done td{color:#6b7280}
    .qty{text-align:center;font-weight:bold;font-size:16px}.rem{color:#dc2626}.pack{color:#6b7280;font-weight:bold}.u{font-size:12px;font-weight:bold;color:#c2410c}
    .chk{display:block;width:100%;min-width:110px;height:38px;border:2px solid #9ca3af;border-radius:5px}
    .total{background:#dbeafe;padding:12px;border-radius:8px;text-align:center;font-size:17px;font-weight:bold;color:#1d4ed8}
    .sign{margin-top:22px;display:flex;justify-content:space-between;font-size:13px}.sign div{width:45%;border-top:1px solid #9ca3af;padding-top:6px;text-align:center}
    @media print{body{padding:5px}}</style></head><body>
    <div class="header"><h1>كشف استلام البضائع — فاتورة #${esc(inv.invoice_number)}</h1>
      <p>المورّد: ${esc(inv.supplier_name)}${inv.target_warehouse_name ? ` | المخزن: ${esc(inv.target_warehouse_name)}` : ''}${inv.receipt_code ? ` | كود الاستلام: ${esc(inv.receipt_code)}` : ''} | الحالة: ${inv.receipt_status === 'RECEIVED' ? 'مستلمة' : inv.receipt_status === 'PARTIAL' ? 'استلام جزئي' : 'لم تستلم'} | تاريخ الشراء: ${esc(fmtDay(inv.created_at))} | الطباعة: ${new Date().toLocaleDateString('en-GB')}</p></div>
    <table><thead><tr><th style="width:52%">المنتج</th><th style="width:14%;text-align:center">متبقي</th><th style="width:34%;text-align:center">تم / المستلم</th></tr></thead>
    <tbody>${inv.items.map((it) => `<tr${it.qty_remaining <= 0 ? ' class="done"' : ''}><td><b>${esc(it.product_sku)}</b> ${esc(it.product_name)}${it.pack_size ? ` <span class="pack">(${esc(it.pack_size)})</span>` : ''}</td>
      <td class="qty rem">${it.qty_remaining > 0 ? `${it.qty_remaining}${it.is_piece_purchase ? ' <span class="u">قطع</span>' : ''}` : '✔'}</td><td style="text-align:center;padding:6px 4px"><span class="chk"></span></td></tr>`).join('')}</tbody></table>
    <div class="total">عدد الأصناف: ${inv.items.length} | إجمالي المتبقي: ${inv.total_qty - inv.total_qty_received}</div>
    <div class="sign"><div>توقيع المستلم</div><div>توقيع المسؤول</div></div></body></html>`);
  if (!win) return;
  // تعليمها «مطبوعة» — مشترك مع صفحة المشتريات
  if (!inv.printed_at) {
    api.post(`/api/inventory/receipts/invoice/${inv.id}/printed`, {}, { quiet: true })
      .then((r) => { if (onPrinted) onPrinted(r.printed_at || new Date().toISOString()); }).catch(() => {});
  }
}

function transportBadge(inv) {
  if (inv.transport_free) return badge('🚚 توصيل مجاني', 'success');
  const paid = Number(inv.transport_paid) || 0;
  const expected = (Number(inv.total_cartons) || 0) * TRANSPORT_PER_CARTON;
  if (paid <= 0) return '';
  if (expected === 0 || paid >= expected) return badge('🚚 نقل كامل', 'success');
  return badge(`🚚 نقل جزئي (${fmtNum(paid)}/${fmtNum(expected)})`, 'warning');
}

// ===== التبويب =====
export async function renderReceipts(S, box) {
  const env = {
    warehouses: S.warehouses, can: S.ctx.can, refresh: () => S.refreshAfterWrite(),
  };
  const manage = S.ctx.can('inventory.manage');
  const isAdmin = S.ctx.can('admin');
  const search = S.receiptSearch;
  if (S.receiptsLoadedFor !== search || !S.pending) box.innerHTML = `<div class="space-y-4">${summary([])}<div class="bg-white rounded-lg shadow p-8 text-center">${spinner('lg')}<p class="mt-4 text-gray-500">جاري التحميل...</p></div></div>`;
  try {
    const d = await api.get(`/api/inventory/receipts/pending${qs({ search })}`, { quiet: true });
    if (S.receiptSearch !== search || S.tab !== 'receipts') return;
    S.pending = d.rows;
    S.receiptsLoadedFor = search;
  } catch (e) {
    toast(e.message || 'فشل في جلب الفواتير المنتظرة', 'err');
    S.pending = S.pending || [];
  }
  paintReceipts(S, box, env, { manage, isAdmin });
}

function summary(list) {
  return `<div class="grid grid-cols-3 gap-4">
    <div class="bg-red-50 border border-red-200 rounded-lg p-4"><div class="flex items-center gap-2 text-red-700">${ic('alert-circle', 'w-5 h-5')}<span class="font-medium">لم تستلم</span></div><p class="text-2xl font-bold text-red-800 mt-2">${list.filter((i) => i.receipt_status === 'NOT_RECEIVED').length}</p></div>
    <div class="bg-yellow-50 border border-yellow-200 rounded-lg p-4"><div class="flex items-center gap-2 text-yellow-700">${ic('clock', 'w-5 h-5')}<span class="font-medium">استلام جزئي</span></div><p class="text-2xl font-bold text-yellow-800 mt-2">${list.filter((i) => i.receipt_status === 'PARTIAL').length}</p></div>
    <div class="bg-blue-50 border border-blue-200 rounded-lg p-4"><div class="flex items-center gap-2 text-blue-700">${ic('package', 'w-5 h-5')}<span class="font-medium">إجمالي المنتظرة</span></div><p class="text-2xl font-bold text-blue-800 mt-2">${list.length}</p></div>
  </div>`;
}

function paintReceipts(S, box, env, { manage, isAdmin }) {
  const list = S.pending || [];
  const cardHtml = (inv) => {
    const open = S.expandedInvoice === inv.id;
    return `<div class="bg-white rounded-lg shadow overflow-hidden" data-inv="${inv.id}">
      <div class="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 cursor-pointer hover:bg-gray-50" data-toggle>
        <div class="flex items-start gap-3"><div class="bg-blue-100 p-2 rounded-lg shrink-0">${ic('file-text', 'w-6 h-6 text-blue-600')}</div>
          <div><div class="flex items-center gap-2 flex-wrap"><span class="font-bold" dir="ltr">#${esc(inv.invoice_number)}</span>
            ${inv.receipt_code ? `<span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-medium" title="كود الاستلام">🔖 <span dir="ltr">${esc(inv.receipt_code)}</span></span>` : ''}
            ${receiptStatusBadge(inv.receipt_status)}${transportBadge(inv)}</div>
            <p class="text-sm text-gray-500">${esc(inv.supplier_name)}</p>
            <div class="flex items-center gap-3 flex-wrap text-xs text-gray-500 mt-1"><span>📅 الشراء: ${esc(fmtDay(inv.created_at))}</span>
              ${(Number(inv.transport_paid) || 0) > 0 ? `<span class="font-medium text-emerald-700">🚚 نقل مدفوع: ${fmtNum(inv.transport_paid)} د.ع</span>` : ''}</div></div></div>
        <div class="flex flex-col sm:flex-row sm:items-center gap-3">
          <div class="grid grid-cols-4 gap-2 sm:flex sm:gap-6">
            <div class="text-center"><p class="text-xs text-gray-500">المنتجات</p><p class="font-bold">${inv.products_count}</p></div>
            <div class="text-center"><p class="text-xs text-gray-500">الكمية</p><p class="font-bold">${inv.total_qty}</p></div>
            <div class="text-center"><p class="text-xs text-gray-500">مستلم</p><p class="font-bold text-green-600">${inv.total_qty_received}</p></div>
            <div class="text-center"><p class="text-xs text-gray-500">متبقي</p><p class="font-bold text-red-600">${inv.total_qty - inv.total_qty_received}</p></div>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            ${manage ? btn('primary', 'sm', `${ic('package', 'w-4 h-4 ml-1')}استلام`, `data-recv="${inv.id}"`) : ''}
            ${manage ? btn('secondary', 'sm', `${ic('truck', 'w-4 h-4 ml-1')}نقل`, 'data-trans title="تسجيل مصروف نقل لهذه الفاتورة"') : ''}
            ${isAdmin ? btn('danger', 'sm', ic('x', 'w-4 h-4'), 'data-arch title="ترحيل إجباري (أدمن)"') : ''}
            ${btn(inv.printed_at ? 'danger' : 'secondary', 'sm', `${ic('printer', 'w-4 h-4 ml-1')}${inv.printed_at ? 'مطبوعة' : 'طباعة'}`, `data-print title="${inv.printed_at ? `مطبوعة — ${esc(fmtDateTime(inv.printed_at))} (اضغط لإعادة الطباعة)` : 'طباعة كشف استلام هذه الفاتورة'}"`)}
            ${btn('secondary', 'sm', ic('history', 'w-4 h-4'), 'data-hist title="تاريخ الاستلامات"')}
            ${ic(open ? 'chevron-up' : 'chevron-down', 'w-5 h-5 text-gray-400')}
          </div></div></div>
      ${open ? `<div class="border-t px-4 py-3 bg-gray-50 overflow-x-auto"><table class="w-full min-w-[600px]"><thead><tr class="text-xs text-gray-500"><th class="text-right py-2">المنتج</th><th class="text-center py-2">النوع</th><th class="text-center py-2">المطلوب</th><th class="text-center py-2">مستلم</th><th class="text-center py-2">متبقي</th></tr></thead>
        <tbody>${inv.items.map((it) => `<tr class="border-t"><td class="py-2"><div class="font-medium">${esc(it.product_name)}</div><div class="text-xs text-gray-500">${esc(it.product_sku)}</div></td>
          <td class="text-center py-2">${typeChip(it)}</td><td class="text-center py-2">${it.is_piece_purchase ? (it.pieces_qty || 0) : it.qty}</td>
          <td class="text-center py-2 text-green-600 font-medium">${it.qty_received}</td>
          <td class="text-center py-2">${it.qty_remaining > 0 ? `<span class="text-red-600 font-medium">${it.qty_remaining}</span>` : ic('check-circle', 'w-5 h-5 text-green-500 mx-auto')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>`;
  };
  box.innerHTML = `<div class="space-y-4">${summary(list)}
    ${!list.length ? `<div class="bg-white rounded-lg shadow p-8 text-center">${ic('check-circle', 'w-16 h-16 text-green-500 mx-auto mb-4')}<p class="text-xl font-medium text-gray-700">لا توجد فواتير منتظرة الاستلام</p><p class="text-gray-500 mt-2">جميع الفواتير المؤكدة تم استلام بضائعها</p></div>`
    : `<div class="space-y-4">${list.map(cardHtml).join('')}</div>`}</div>`;
  box.querySelectorAll('[data-inv]').forEach((el) => {
    const inv = list.find((x) => x.id === Number(el.dataset.inv));
    el.querySelector('[data-toggle]').addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      S.expandedInvoice = S.expandedInvoice === inv.id ? null : inv.id;
      paintReceipts(S, box, env, { manage, isAdmin });
    });
    el.querySelector('[data-recv]')?.addEventListener('click', (e) => { e.stopPropagation(); handleOpenReceipt(inv, env); });
    el.querySelector('[data-trans]')?.addEventListener('click', (e) => { e.stopPropagation(); openTransport(inv, env); });
    el.querySelector('[data-arch]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await twConfirm(`ترحيل إجباري للفاتورة #${inv.invoice_number}؟\n(ستختفي من قائمة الاستلام المنتظرة)`, { variant: 'danger', title: 'ترحيل إجباري', confirmText: 'ترحيل' }))) return;
      try {
        await api.post(`/api/inventory/receipts/invoice/${inv.id}/archive-pending`, { archived: true });
        toast('تم الترحيل الإجباري', 'ok');
        env.refresh();
      } catch (_) { /* الخطأ ظاهر */ }
    });
    el.querySelector('[data-print]').addEventListener('click', (e) => {
      e.stopPropagation();
      printReceiptSheet(inv, (stamp) => { inv.printed_at = stamp; if (S.tab === 'receipts') paintReceipts(S, box, env, { manage, isAdmin }); });
    });
    el.querySelector('[data-hist]').addEventListener('click', (e) => { e.stopPropagation(); openHistory(inv, env); });
  });
}
