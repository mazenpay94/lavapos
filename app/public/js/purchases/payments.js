// © 2026 Lava Tools — MIT License (see LICENSE)
// الدفع: «دفع سريع» لفاتورة شراء (6 أنواع: دينار، دولار بسعر صرف، دولار من صندوق $، دينار من صندوق $، سماح د.ع، سماح $)
// و«دفعات الفاتورة» (عرض وتعديل وحذف) — نفس نظام الدفع بالبرنامج الحالي
import { api } from '../api.js';
import { esc, toast } from '../ui.js';
import {
  twModal, btn, busy, twConfirm,
} from '../tw.js';
import {
  ic, money, store, balanceOf, loadBoxes, loadRate, dateEN, timeEN, digitsOnly, spinner, nfmt,
} from './util.js';

const TYPES = [
  ['IQD_FROM_IQD', 'دينار', 'من الصندوق', 'blue'],
  ['USD_FROM_IQD', 'دولار', 'بسعر صرف', 'blue'],
  ['USD_FROM_USD', 'دولار', 'من صندوق $', 'blue'],
  ['IQD_FROM_USD', 'دينار', 'من صندوق $', 'blue'],
  ['DISCOUNT', 'سماح', 'د.ع', 'purple'],
  ['DISCOUNT_USD', 'سماح', '$', 'purple'],
];
const isDisc = (t) => t === 'DISCOUNT' || t === 'DISCOUNT_USD';
const isIqdAmount = (t) => t === 'IQD_FROM_IQD' || t === 'IQD_FROM_USD' || t === 'DISCOUNT';

// دينار الدفعة المدفوعة من صندوق الدولار: يبقى الأصلي ما لم يتغيّر الدولار أو السعر
const editedIqd = (v, ed) => (ed.usd === v.deductedUsd && ed.rate === v.rate ? (v.appliedIqd || v.amountPaid) : Math.round(ed.usd * ed.rate));

// فتح دفع سريع لمورد: أقدم فاتورة مؤكدة غير مسددة بالكامل
export async function quickPayForSupplier(supplierId, opts) {
  const d = await api.get(`/api/purchases?supplier_id=${supplierId}&status=CONFIRMED&limit=200`);
  const unpaid = d.rows.filter((inv) => (Number(inv.total_iqd) - Number(inv.paid_iqd || 0)) > 0 || (Number(inv.total_usd) - Number(inv.paid_usd || 0)) > 0)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (!unpaid.length) { toast('لا توجد فواتير غير مسددة لهذا المورد', 'err'); return null; }
  const full = (await api.get(`/api/purchases/${unpaid[0].id}`)).invoice;
  return quickPayModal(full, opts);
}

export async function quickPayModal(invoice, { isAdmin = false, onChanged } = {}) {
  let inv = invoice;
  const [settings] = await Promise.all([
    api.get('/api/settings', { quiet: true }).then((x) => x.settings).catch(() => ({})),
    loadBoxes(),
    loadRate(),
  ]);
  const active = store.boxes.filter((a) => a.active);
  const sup = store.suppliers.find((s) => s.id === inv.supplier_id);
  const defBox = Number(sup && sup.default_box_id) || null;
  const S = {
    type: 'IQD_FROM_IQD',
    amount: 0,
    amountText: '',
    rate: Number(settings.usd_rate) || store.rate || 1500,
    lock: true,
    boxId: defBox && active.some((a) => a.id === defBox) ? defBox : (active[0] ? active[0].id : ''),
    reverse: 0,
    fee: 0,
    autoFee: null,
    feeDraft: null,
    saving: false,
  };
  const settingsRate = Number(settings.usd_rate) || 1500;
  const m = twModal({ title: 'دفع سريع', size: 'lg', body: '<div class="space-y-4" data-root></div>' });
  const root = m.body.querySelector('[data-root]');
  const box = () => store.boxes.find((a) => Number(a.id) === Number(S.boxId)) || null;
  const feeIsIqd = () => S.type === 'IQD_FROM_IQD' || S.type === 'IQD_FROM_USD';
  const capRate = () => (feeIsIqd() ? Number(settings.transfer_fee_per_million_iqd) || 0 : Number(settings.transfer_fee_per_10000_usd) || 0);
  const maxFee = () => {
    const r = capRate();
    if (!(r > 0) || isDisc(S.type)) return null;
    return feeIsIqd() ? Math.round(Math.ceil(Math.abs(S.amount) / 1000000) * r) : Number((Math.ceil(Math.abs(S.amount) / 10000) * r).toFixed(2));
  };
  const exceeds = () => { const mf = maxFee(); return mf !== null && S.fee > mf; };
  const boxRawFee = () => Number(box() && box().transfer_fee_per_million_iqd) || 0;
  // أجور حوالة الصندوق تُحسب تلقائياً (للدينار) وتبقى قابلة للتعديل
  const autoFee = () => {
    const rate = feeIsIqd() && !isDisc(S.type) ? boxRawFee() : 0;
    if (rate > 0) {
      const fee = Math.round(Math.abs(S.amount) * rate / 1000000 / 100) * 100;
      S.autoFee = fee;
      S.fee = fee;
    } else if (S.autoFee !== null) {
      const a = S.autoFee;
      S.autoFee = null;
      if (S.fee === a) S.fee = 0;
    }
  };
  const remIqd = () => Number(inv.total_iqd) - Number(inv.paid_iqd || 0);
  const remUsd = () => Number(inv.total_usd || 0) - Number(inv.paid_usd || 0);

  function summaryHtml() {
    if (!(S.amount !== 0 && (isDisc(S.type) || S.boxId))) return '';
    const d = isDisc(S.type);
    const lines = [];
    const fee = S.fee;
    if (S.type === 'IQD_FROM_IQD') {
      lines.push(`<p class="text-sm text-blue-700">سيتم خصم <span class="font-bold" dir="ltr">${nfmt(S.amount)} د.ع</span> من الصندوق</p>`);
      if (fee > 0) {
        lines.push(`<p class="text-sm text-orange-600">+ أجور حوالة: <span class="font-bold" dir="ltr">${nfmt(fee)} د.ع</span></p>`);
        lines.push(`<p class="text-sm text-red-600 font-bold mt-1 pt-1 border-t border-red-200">إجمالي الخصم: <span dir="ltr">${nfmt(S.amount + fee)} د.ع</span></p>`);
      }
    } else if (S.type === 'USD_FROM_IQD') {
      const iqd = S.reverse || Math.round(S.amount * S.rate);
      lines.push(`<p class="text-sm text-blue-700">سيتم دفع <span class="font-bold" dir="ltr">$ ${nfmt(S.amount)}</span> للمورد</p>`);
      lines.push(`<p class="text-sm text-blue-700">سيتم خصم <span class="font-bold" dir="ltr">${nfmt(iqd)} د.ع</span> من الصندوق</p>`);
      if (fee > 0) {
        lines.push(`<p class="text-sm text-orange-600">+ أجور حوالة: <span class="font-bold" dir="ltr">${nfmt(Math.round(fee * S.rate))} د.ع</span> ($ ${fee})</p>`);
        lines.push(`<p class="text-sm text-red-600 font-bold mt-1 pt-1 border-t border-red-200">إجمالي الخصم من الصندوق: <span dir="ltr">${nfmt(iqd + Math.round(fee * S.rate))} د.ع</span></p>`);
      }
    } else if (S.type === 'USD_FROM_USD') {
      lines.push(`<p class="text-sm text-blue-700">سيتم خصم <span class="font-bold" dir="ltr">$ ${nfmt(S.amount)}</span> من الصندوق</p>`);
      if (fee > 0) {
        lines.push(`<p class="text-sm text-orange-600">+ أجور حوالة: <span class="font-bold" dir="ltr">$ ${nfmt(fee)}</span></p>`);
        lines.push(`<p class="text-sm text-red-600 font-bold mt-1 pt-1 border-t border-red-200">إجمالي الخصم: <span dir="ltr">$ ${nfmt(S.amount + fee)}</span></p>`);
      }
    } else if (S.type === 'IQD_FROM_USD') {
      const usd = S.reverse || Number((S.amount / S.rate).toFixed(2));
      lines.push(`<p class="text-sm text-blue-700">سيتم دفع <span class="font-bold" dir="ltr">${nfmt(S.amount)} د.ع</span> للمورد</p>`);
      lines.push(`<p class="text-sm text-blue-700">سيتم خصم <span class="font-bold" dir="ltr">$ ${nfmt(usd)}</span> من الصندوق</p>`);
      if (fee > 0) {
        lines.push(`<p class="text-sm text-orange-600">+ أجور حوالة: <span class="font-bold" dir="ltr">$ ${(fee / S.rate).toFixed(2)}</span> (${nfmt(fee)} د.ع)</p>`);
        lines.push(`<p class="text-sm text-red-600 font-bold mt-1 pt-1 border-t border-red-200">إجمالي الخصم من الصندوق: <span dir="ltr">$ ${((S.reverse || (S.amount / S.rate)) + fee / S.rate).toFixed(2)}</span></p>`);
      }
    } else if (S.type === 'DISCOUNT') {
      lines.push(`<p class="text-sm text-purple-700">سيتم إضافة سماح (خصم) بقيمة <span class="font-bold" dir="ltr">${nfmt(S.amount)} د.ع</span></p>`);
      lines.push('<p class="text-sm text-purple-600">ستنقص ذمة المورد بدون سحب من الصندوق</p>');
    } else {
      lines.push(`<p class="text-sm text-purple-700">سيتم إضافة سماح (خصم) بقيمة <span class="font-bold" dir="ltr">$ ${nfmt(S.amount)}</span></p>`);
      lines.push('<p class="text-sm text-purple-600">ستنقص ذمة المورد بدون سحب من الصندوق</p>');
    }
    return `<div class="${d ? 'bg-purple-50 border-purple-200' : 'bg-blue-50 border-blue-200'} border rounded-lg p-3">
      <p class="text-sm font-medium ${d ? 'text-purple-800' : 'text-blue-800'} mb-2">ملخص العملية:</p>${lines.join('')}</div>`;
  }

  function capHtml() {
    const mf = maxFee();
    const cur = feeIsIqd() ? 'د.ع' : '$';
    return `<p class="text-xs text-gray-400">تُخصم من الصندوق ولا تُسجل على ذمة التاجر${mf !== null ? ` — <span class="text-gray-500">الحد المسموح: ${cur === '$' ? '$' : ''}${nfmt(mf)} ${cur === '$' ? '' : 'د.ع'} (${nfmt(capRate())} لكل ${feeIsIqd() ? '1,000,000 د.ع' : '10,000 $'} أو جزء منها)</span>` : ''}</p>
      ${exceeds() ? `<p class="text-xs text-red-600 font-medium">⛔ أجور الحوالة تتجاوز السقف المسموح (${nfmt(mf)} ${cur}). راجع الأدمن لرفع السقف من الإعدادات.</p>` : ''}`;
  }

  function feeFieldsHtml() {
    if (isDisc(S.type)) return '';
    const inp = (attr, val, cls = 'border-gray-300', ph = '0', mode = 'numeric') => `<input type="text" inputmode="${mode}" ${attr} value="${val}" class="w-full px-3 py-2 border ${cls} rounded-lg" placeholder="${ph}" dir="ltr">`;
    if (S.type === 'USD_FROM_IQD') {
      return `<div><label class="block text-sm font-medium text-gray-700 mb-1">أجور حوالة ($)</label>${inp('data-fee-usd', S.fee || '', 'border-gray-300', '$ 0', 'decimal')}</div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">أجور حوالة (د.ع)</label>${inp('data-fee-iqd', S.fee ? nfmt(Math.round(S.fee * S.rate)) : '', 'border-blue-300 bg-blue-50')}</div>`;
    }
    if (S.type === 'IQD_FROM_USD') {
      return `<div><label class="block text-sm font-medium text-gray-700 mb-1">أجور حوالة (د.ع)</label>${inp('data-fee-iqd', S.fee ? nfmt(S.fee) : '')}</div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">أجور حوالة ($)</label>${inp('data-fee-usd', S.fee ? Number((S.fee / S.rate).toFixed(2)) : '', 'border-blue-300 bg-blue-50', '$ 0', 'decimal')}</div>`;
    }
    return `<div class="col-span-2"><label class="block text-sm font-medium text-gray-700 mb-1">أجور حوالة (اختياري) ${S.type === 'USD_FROM_USD' ? '($)' : '(د.ع)'}</label>
      ${S.type === 'USD_FROM_USD' ? inp('data-fee-usd', S.fee || '', 'border-gray-300', '$ 0', 'decimal') : inp('data-fee-iqd', S.fee ? nfmt(S.fee) : '')}</div>`;
  }

  function render() {
    const bal = balanceOf(inv.supplier_id);
    const bi = Number(bal.balance_iqd) || 0;
    const bu = Number(bal.balance_usd) || 0;
    const b = box();
    const raw = boxRawFee();
    root.innerHTML = `
      <div class="bg-gray-50 rounded-lg p-3"><div class="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        <div class="flex justify-between"><span class="text-gray-600">فاتورة رقم:</span><span class="font-medium" dir="ltr">#${inv.invoice_number}</span></div>
        <div class="flex justify-between"><span class="text-gray-600">المورد:</span><span class="font-medium">${esc(inv.supplier_name || '')}</span></div>
        <div class="flex justify-between"><span class="text-gray-600">المبلغ المتبقي (د.ع):</span><span class="font-medium text-red-600" dir="ltr">${money(remIqd(), 'IQD')}</span></div>
        ${Number(inv.total_usd) > 0 ? `<div class="flex justify-between text-sm"><span class="text-gray-600">المبلغ المتبقي ($):</span><span class="font-medium text-green-600" dir="ltr">${money(Math.round(remUsd() * 100) / 100, 'USD')}</span></div>` : ''}
      </div></div>
      <div class="bg-orange-50 border border-orange-200 rounded-lg p-3">
        <div class="flex items-center gap-2 mb-2">${ic('wallet', 'w-4 h-4 text-orange-700')}<span class="font-bold text-orange-800 text-sm">ذمة التاجر</span></div>
        <div class="grid grid-cols-3 gap-2">
          <div class="text-center p-2 bg-white rounded border"><p class="text-[10px] text-gray-500">ذمة الدينار</p><p class="font-bold text-sm" dir="ltr">${money(bi, 'IQD')}</p></div>
          <div class="text-center p-2 bg-white rounded border border-green-200"><p class="text-[10px] text-green-600">ذمة الدولار</p><p class="font-bold text-sm text-green-700" dir="ltr">${money(bu, 'USD')}</p></div>
          <div class="text-center p-2 bg-white rounded border border-orange-200"><p class="text-[10px] text-orange-600">الإجمالي (د.ع)</p><p class="font-bold text-sm text-orange-700" dir="ltr">${money(Math.round(bu * (S.rate || settingsRate) + bi), 'IQD')}</p></div>
        </div></div>
      <div><label class="block text-sm font-medium text-gray-700 mb-2">طريقة الدفع</label>
        <div class="grid grid-cols-6 gap-2">${TYPES.map(([k, a, sub, col]) => `<label class="flex flex-col items-center p-3 border rounded-lg cursor-pointer transition-colors ${S.type === k ? `border-${col}-500 bg-${col}-50` : 'hover:bg-gray-50'}">
          <input type="radio" name="paymentType" value="${k}" ${S.type === k ? 'checked' : ''} class="sr-only" data-type>
          <div class="text-xs font-medium text-center ${col === 'purple' ? 'text-purple-700' : ''}">${a}</div><div class="text-[10px] text-gray-500">${sub}</div></label>`).join('')}</div></div>
      <div class="grid grid-cols-2 gap-4">
        ${S.type === 'USD_FROM_IQD' || S.type === 'IQD_FROM_USD' ? `<div>
          <div class="flex items-center justify-between mb-1"><label class="text-sm font-medium text-gray-700">سعر الصرف (1$ = ؟ د.ع)</label>
            <label class="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" data-lock ${S.lock ? 'checked' : ''} class="w-4 h-4 rounded border-gray-300 text-blue-600">
            <span class="text-xs ${S.lock ? 'text-blue-600 font-medium' : 'text-gray-500'}">تثبيت</span></label></div>
          <input type="number" step="0.01" data-rate value="${S.rate}" class="w-full px-3 py-2 border rounded-lg ${S.lock ? 'border-blue-400 bg-blue-50' : 'border-gray-300'}" dir="ltr">
          <p class="text-xs text-gray-500 mt-1">سعر الصرف من الإعدادات: ${settingsRate ? nfmt(settingsRate) : 'غير محدد'} د.ع${S.lock ? '<span class="text-blue-600 mr-2">🔒 مثبّت</span>' : ''}</p></div>` : ''}
        ${!isDisc(S.type) ? `<div class="col-span-2"><label class="block text-sm font-medium text-gray-700 mb-1">الصندوق</label>
          <select data-box class="w-full px-3 py-2 border border-gray-300 rounded-lg"><option value="">اختر الصندوق</option>
            ${active.map((a) => `<option value="${a.id}" ${String(a.id) === String(S.boxId) ? 'selected' : ''}>${esc(a.name)} (${nfmt(a.balance_iqd)} د.ع | $ ${nfmt(a.balance_usd)})</option>`).join('')}</select>
          ${S.boxId && feeIsIqd() && (isAdmin || raw > 0) ? `<div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">${S.feeDraft === null
    ? `<span>أجور حوالة هذا الصندوق: ${raw > 0 ? `<span class="font-bold text-gray-700" dir="ltr">${nfmt(raw)} د.ع</span> لكل 1,000,000 د.ع (تُحسب تلقائياً)` : 'غير محددة (تُكتب يدوياً)'}</span>
              ${isAdmin ? `<button type="button" class="text-blue-600 hover:underline" data-feeedit>${raw > 0 ? 'تعديل' : 'تحديد'}</button>` : ''}`
    : `<span>أجور حوالة هذا الصندوق لكل 1,000,000 د.ع:</span>
              <input type="text" inputmode="numeric" data-feedraft value="${esc(S.feeDraft)}" class="w-24 px-2 py-1 border border-gray-300 rounded" placeholder="0" dir="ltr">
              <button type="button" data-feesave class="px-2 py-1 rounded bg-blue-600 text-white disabled:opacity-50">حفظ</button>
              <button type="button" data-feecancel class="text-gray-500 hover:underline">إلغاء</button>`}</div>` : ''}
        </div>` : ''}
        <div><label class="block text-sm font-medium text-gray-700 mb-1">المبلغ ${isIqdAmount(S.type) ? '(د.ع)' : '($)'}</label>
          <input type="text" inputmode="${isIqdAmount(S.type) ? 'numeric' : 'decimal'}" data-amount value="${esc(S.amountText)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="${isIqdAmount(S.type) ? 'المبلغ بالدينار' : 'المبلغ بالدولار'}" dir="ltr"></div>
        ${S.type === 'USD_FROM_IQD' ? `<div><label class="block text-sm font-medium text-gray-700 mb-1">المبلغ المخصوم من الصندوق (د.ع)</label>
          <input type="text" inputmode="numeric" data-reverse value="${S.reverse ? nfmt(S.reverse) : ''}" class="w-full px-3 py-2 border border-blue-300 bg-blue-50 rounded-lg" placeholder="المبلغ بالدينار" dir="ltr"></div>` : ''}
        ${S.type === 'IQD_FROM_USD' ? `<div><label class="block text-sm font-medium text-gray-700 mb-1">المبلغ المخصوم من الصندوق ($)</label>
          <input type="number" step="0.01" data-reverse value="${S.reverse || ''}" class="w-full px-3 py-2 border border-blue-300 bg-blue-50 rounded-lg" placeholder="المبلغ بالدولار" dir="ltr"></div>` : ''}
        ${feeFieldsHtml()}
        ${!isDisc(S.type) ? `<div class="col-span-2 -mt-2 space-y-1" data-cap>${capHtml()}</div>` : ''}
      </div>
      <div data-sum>${summaryHtml()}</div>
      <div class="flex justify-end gap-3 pt-4 border-t">
        ${btn('secondary', 'md', 'إلغاء', 'data-cancel')}
        ${btn('primary', 'md', isDisc(S.type) ? 'تأكيد السماح' : 'تأكيد الدفع', `data-ok ${(!isDisc(S.type) && !S.boxId) || exceeds() ? 'disabled' : ''}`)}
      </div>`;
    bind();
    if (b === null && !isDisc(S.type)) { /* بلا صندوق */ }
  }

  // تحديث الحقول المشتقة بلا إعادة رسم الحقل المكتوب فيه
  function refresh(except) {
    const q = (s) => root.querySelector(s);
    const setv = (s, v) => { const el = q(s); if (el && el !== except) el.value = v; };
    if (S.type === 'USD_FROM_IQD') setv('[data-reverse]', S.reverse ? nfmt(S.reverse) : '');
    if (S.type === 'IQD_FROM_USD') setv('[data-reverse]', S.reverse || '');
    setv('[data-rate]', S.rate);
    if (S.type === 'USD_FROM_IQD') { setv('[data-fee-usd]', S.fee || ''); setv('[data-fee-iqd]', S.fee ? nfmt(Math.round(S.fee * S.rate)) : ''); }
    if (S.type === 'IQD_FROM_USD') { setv('[data-fee-iqd]', S.fee ? nfmt(S.fee) : ''); setv('[data-fee-usd]', S.fee ? Number((S.fee / S.rate).toFixed(2)) : ''); }
    if (S.type === 'IQD_FROM_IQD') setv('[data-fee-iqd]', S.fee ? nfmt(S.fee) : '');
    if (S.type === 'USD_FROM_USD') setv('[data-fee-usd]', S.fee || '');
    const cap = q('[data-cap]');
    if (cap) cap.innerHTML = capHtml();
    q('[data-sum]').innerHTML = summaryHtml();
    const ok = q('[data-ok]');
    if (ok) ok.disabled = (!isDisc(S.type) && !S.boxId) || exceeds() || S.saving;
  }
  // S.iqdTyped: مبلغ الدينار المكتوب باليد لا يعيد البرنامج حسابه
  const syncAmount = (val) => {
    S.amount = val;
    S.amountText = !val ? '' : (isIqdAmount(S.type) ? nfmt(Math.round(val)) : String(val));
    const el = root.querySelector('[data-amount]');
    if (el) el.value = S.amountText;
  };

  function bind() {
    const q = (s) => root.querySelector(s);
    root.querySelectorAll('[data-type]').forEach((r) => r.addEventListener('change', () => {
      S.type = r.value;
      S.amount = 0; S.amountText = ''; S.reverse = 0; S.iqdTyped = false; S.fee = 0; S.autoFee = null; S.feeDraft = null;
      render();
    }));
    q('[data-cancel]').addEventListener('click', () => m.close());
    const lock = q('[data-lock]');
    if (lock) {
      lock.addEventListener('change', () => {
        S.lock = lock.checked;
        if (!S.lock) {
          S.rate = settingsRate;
          if (S.type === 'USD_FROM_IQD' && S.rate > 0 && !S.iqdTyped) S.reverse = Math.round(S.amount * S.rate);
          if (S.type === 'IQD_FROM_USD' && S.rate > 0) S.reverse = Number((S.amount / S.rate).toFixed(2));
        }
        render();
      });
    }
    const rate = q('[data-rate]');
    if (rate) {
      rate.addEventListener('input', () => {
        const r = parseFloat(rate.value) || 0;
        S.rate = r;
        if (S.type === 'USD_FROM_IQD' && r > 0 && S.reverse > 0) syncAmount(Number((S.reverse / r).toFixed(2)));
        if (S.type === 'IQD_FROM_USD' && r > 0 && S.amount > 0) S.reverse = Number((S.amount / r).toFixed(2));
        refresh(rate);
      });
    }
    const bsel = q('[data-box]');
    if (bsel) bsel.addEventListener('change', () => { S.boxId = bsel.value ? Number(bsel.value) : ''; S.feeDraft = null; autoFee(); render(); });
    const fe = q('[data-feeedit]');
    if (fe) fe.addEventListener('click', () => { const r = boxRawFee(); S.feeDraft = r ? nfmt(r) : ''; render(); setTimeout(() => q('[data-feedraft]')?.focus(), 20); });
    const fd = q('[data-feedraft]');
    if (fd) {
      fd.addEventListener('input', () => { const n = digitsOnly(fd.value); S.feeDraft = n ? nfmt(n) : ''; fd.value = S.feeDraft; });
      fd.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveBoxFee(); } });
      q('[data-feesave]').addEventListener('click', saveBoxFee);
      q('[data-feecancel]').addEventListener('click', () => { S.feeDraft = null; render(); });
    }
    const amt = q('[data-amount]');
    amt.addEventListener('input', () => {
      const input = String(amt.value);
      const neg = isDisc(S.type) && input.trim().startsWith('-');
      let val = 0;
      let text = '';
      if (isIqdAmount(S.type)) {
        const digits = input.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d]/g, '');
        const n = digits === '' ? 0 : Number(digits);
        val = neg ? -n : n;
        text = digits === '' ? (neg ? '-' : '') : (neg ? '-' : '') + n.toLocaleString('en-US');
      } else {
        let cleaned = input.replace(/[^\d.]/g, '');
        const dot = cleaned.indexOf('.');
        if (dot !== -1) cleaned = cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
        const n = cleaned === '' || cleaned === '.' ? 0 : (Number(cleaned) || 0);
        val = neg ? -n : n;
        text = (neg ? '-' : '') + cleaned;
      }
      S.amount = val;
      S.amountText = text;
      amt.value = text;
      if (isIqdAmount(S.type)) S.iqdTyped = val !== 0;
      if (S.lock) {
        if (S.type === 'USD_FROM_IQD' && !S.iqdTyped) S.reverse = Math.round(val * S.rate);
        if (S.type === 'IQD_FROM_USD') S.reverse = Number((val / S.rate).toFixed(2));
      } else {
        if (S.type === 'USD_FROM_IQD' && S.reverse > 0 && val !== 0) S.rate = Math.round(S.reverse / val);
        if (S.type === 'IQD_FROM_USD' && S.reverse > 0 && val !== 0) S.rate = Math.round(val / S.reverse);
      }
      autoFee();
      refresh(amt);
    });
    const rev = q('[data-reverse]');
    if (rev) {
      rev.addEventListener('input', () => {
        if (S.type === 'USD_FROM_IQD') {
          const iqd = digitsOnly(rev.value);
          S.reverse = iqd;
          S.iqdTyped = iqd > 0;
          rev.value = iqd ? nfmt(iqd) : '';
          if (S.lock) { if (S.rate > 0) syncAmount(Number((iqd / S.rate).toFixed(2))); } else if (S.amount > 0) S.rate = Math.round(iqd / S.amount);
        } else {
          const usd = Number(rev.value) || 0;
          S.reverse = usd;
          if (S.lock) { if (S.rate > 0 && !S.iqdTyped) syncAmount(Math.round(usd * S.rate)); } else if (S.amount > 0 && usd > 0) S.rate = Math.round(S.amount / usd);
        }
        autoFee();
        refresh(rev);
      });
    }
    const fUsd = q('[data-fee-usd]');
    const fIqd = q('[data-fee-iqd]');
    if (fUsd) {
      fUsd.addEventListener('input', () => {
        const usd = Number(String(fUsd.value).replace(/[^\d.]/g, '')) || 0;
        if (S.type === 'IQD_FROM_USD') S.fee = Math.round(usd * S.rate); else S.fee = usd;
        S.autoFee = null;
        refresh(fUsd);
      });
    }
    if (fIqd) {
      fIqd.addEventListener('input', () => {
        const iqd = digitsOnly(fIqd.value);
        fIqd.value = iqd ? nfmt(iqd) : '';
        if (S.type === 'USD_FROM_IQD') S.fee = S.rate > 0 ? Number((iqd / S.rate).toFixed(2)) : 0; else S.fee = iqd;
        S.autoFee = null;
        refresh(fIqd);
      });
    }
    q('[data-ok]').addEventListener('click', submit);
  }

  async function saveBoxFee() {
    if (!S.boxId || S.feeDraft === null) return;
    const rate = digitsOnly(S.feeDraft);
    try {
      await api.put(`/api/purchases/boxes/${S.boxId}/fee`, { rate });
      const bx = box();
      if (bx) bx.transfer_fee_per_million_iqd = rate;
      S.feeDraft = null;
      toast(rate > 0 ? `أجور حوالة الصندوق: ${nfmt(rate)} د.ع لكل مليون` : 'أُلغي الاحتساب التلقائي لأجور حوالة الصندوق', 'ok');
      autoFee();
      render();
    } catch (_) { /* الرسالة من الخادم */ }
  }

  async function submit() {
    const okBtn = root.querySelector('[data-ok]');
    if (isDisc(S.type)) {
      if (!inv) { toast('يرجى اختيار الفاتورة', 'err'); return; }
    } else {
      if (!inv || !S.boxId) { toast('يرجى ملء جميع الحقول', 'err'); return; }
      if (exceeds()) { toast(`أجور الحوالة تتجاوز السقف المسموح: ${nfmt(maxFee())} ${feeIsIqd() ? 'د.ع' : '$'}`, 'err'); return; }
      if (S.amount < 0) { toast('المبلغ السالب مسموح للسماح فقط، وليس للدفع', 'err'); return; }
    }
    if (!S.amount) { toast('أدخل المبلغ', 'err'); return; }
    const supName = inv.supplier_name || '';
    const base = `دفع سريع - ${supName} - فاتورة #${inv.invoice_number}`;
    let body;
    if (S.type === 'DISCOUNT' || S.type === 'DISCOUNT_USD') {
      const cur = S.type === 'DISCOUNT' ? 'IQD' : 'USD';
      body = {
        is_discount: true, currency: cur, debt_currency: cur, amount: S.amount, notes: `سماح (خصم) - فاتورة #${inv.invoice_number}`,
      };
    } else if (S.type === 'IQD_FROM_IQD') {
      body = {
        currency: 'IQD', debt_currency: 'IQD', amount: S.amount, box_id: S.boxId, transfer_fee: S.fee || 0, fee_debt: S.fee || 0, notes: `${base}${S.fee ? ` + حوالة ${S.fee}` : ''}`,
      };
    } else if (S.type === 'USD_FROM_IQD') {
      const iqd = S.reverse || Math.round(S.amount * S.rate);
      const rate = S.amount > 0 ? Math.round(iqd / S.amount) : S.rate;
      body = {
        currency: 'IQD', amount: iqd, debt_currency: 'USD', debt_amount: S.amount, rate, box_id: S.boxId, transfer_fee: S.fee ? Math.round(S.fee * rate) : 0, fee_debt: S.fee || 0,
        notes: `${base} (${S.amount}$ = ${nfmt(iqd)} د.ع)${S.fee ? ` + حوالة $${S.fee}` : ''}`,
      };
    } else if (S.type === 'USD_FROM_USD') {
      body = {
        currency: 'USD', debt_currency: 'USD', amount: S.amount, box_id: S.boxId, transfer_fee: S.fee || 0, fee_debt: S.fee || 0, notes: `${base}${S.fee ? ` + حوالة $${S.fee}` : ''}`,
      };
    } else {
      const usd = S.reverse || (S.amount / S.rate);
      const rate = usd > 0 ? Math.round(S.amount / usd) : S.rate;
      body = {
        currency: 'USD', amount: Math.round(usd * 100) / 100, debt_currency: 'IQD', debt_amount: S.amount, rate, box_id: S.boxId,
        transfer_fee: S.fee ? Math.round((S.fee / rate) * 100) / 100 : 0, fee_debt: S.fee || 0,
        notes: `${base} (${nfmt(S.amount)} د.ع = $${Math.round(usd * 100) / 100})${S.fee ? ` + حوالة ${S.fee}` : ''}`,
      };
    }
    S.saving = true;
    busy(okBtn, true);
    try {
      await api.post(`/api/purchases/${inv.id}/pay`, body);
      if (isDisc(S.type)) toast(`تم إضافة سماح بقيمة ${nfmt(S.amount)} ${S.type === 'DISCOUNT' ? 'د.ع' : '$'}`, 'ok');
      else toast('تم الدفع بنجاح', 'ok');
      // سعر الصرف المستعمل يصير سعر الإعدادات (لأنواع الصرف فقط)
      if ((S.type === 'USD_FROM_IQD' || S.type === 'IQD_FROM_USD') && S.rate > 0 && Number(settings.usd_rate) !== S.rate) {
        try { await api.put('/api/settings', { usd_rate: String(S.rate) }, { quiet: true }); settings.usd_rate = S.rate; store.rate = S.rate; } catch (_) { /* بلا صلاحية */ }
      }
      S.amount = 0; S.amountText = ''; S.reverse = 0; S.iqdTyped = false; S.fee = 0; S.autoFee = null;
      if (onChanged) await onChanged();
      try { inv = (await api.get(`/api/purchases/${inv.id}`)).invoice; } catch (_) { /* ignore */ }
      await loadBoxes();
    } catch (_) { /* الرسالة من الخادم */ }
    S.saving = false;
    render();
  }

  render();
  return m;
}

// ===== دفعات الفاتورة: عرض + تعديل + حذف =====
export function paymentsModal(invoice, { onChanged } = {}) {
  const S = { rows: null, editing: null, saving: false };
  const m = twModal({ title: `دفعات الفاتورة #${invoice.invoice_number || ''}`, size: 'lg', body: '<div class="space-y-4" data-root></div>', onClose: () => { S.editing = null; } });
  const root = m.body.querySelector('[data-root]');
  const view = (p) => {
    const isUsd = (p.debt_currency || p.currency) === 'USD';
    const cashUsd = p.currency === 'USD';
    return {
      isUsd,
      amountPaid: Number(p.debt_amount ?? p.amount) || 0,
      rate: Number(p.rate) || 0,
      deductedIqd: isUsd && !cashUsd ? Number(p.amount) || 0 : 0,
      deductedUsd: !isUsd && cashUsd ? Number(p.amount) || 0 : 0,
      appliedIqd: Number(p.applied_iqd) || 0,
      isDiscount: !!p.is_discount,
    };
  };
  const totals = () => {
    const rows = S.rows || [];
    const iqd = rows.reduce((s, p) => { const v = view(p); return s + (!v.isUsd ? (v.appliedIqd || v.amountPaid) : 0); }, 0);
    const usd = rows.reduce((s, p) => { const v = view(p); return s + (v.isUsd ? (v.amountPaid || Number(p.applied_usd) || 0) : 0); }, 0);
    return { iqd, usd };
  };
  const startEdit = (p) => {
    const v = view(p);
    const e = { id: p.id, note: p.notes || '' };
    if (v.isUsd && v.deductedIqd > 0) { e.amount = Math.round(v.deductedIqd); e.rate = v.rate; e.usd = v.amountPaid; } else if (!v.isUsd && v.deductedUsd > 0) { e.usd = v.deductedUsd; e.rate = v.rate; e.amount = v.appliedIqd || v.amountPaid; } else { e.amount = v.isUsd ? 0 : (v.appliedIqd || v.amountPaid); e.usd = v.amountPaid; e.rate = v.rate; }
    S.editing = e;
    draw();
  };
  function card(p, idx) {
    const v = view(p);
    let type = '🏦 دينار';
    let color = 'border-green-200 bg-green-50/50';
    if (v.isDiscount) { type = '🏷️ سماح'; color = 'border-purple-200 bg-purple-50/50'; } else if (v.isUsd && v.deductedIqd > 0) { type = '💵→🏦 دولار من دينار'; color = 'border-blue-200 bg-blue-50/50'; } else if (!v.isUsd && v.deductedUsd > 0) { type = '🏦→💵 دينار من دولار'; color = 'border-blue-200 bg-blue-50/50'; } else if (v.isUsd) type = '💵 دولار';
    const ed = S.editing && S.editing.id === p.id ? S.editing : null;
    const field = (label, inner) => `<div><span class="text-gray-500 text-xs">${label}</span>${inner}</div>`;
    const einp = (attr, val, type2 = 'text', mode = '') => `<input type="${type2}" dir="ltr" ${mode ? `inputmode="${mode}"` : ''} ${type2 === 'number' ? 'step="any"' : ''} ${attr} value="${val}" class="w-full px-2 py-1 border border-yellow-400 rounded text-sm mt-0.5">`;
    let details;
    if (v.isUsd && v.deductedIqd > 0) {
      details = field('المبلغ (د.ع):', ed ? einp('data-e-amount', ed.amount ? nfmt(ed.amount) : '', 'text', 'numeric') : `<p class="font-bold text-red-600" dir="ltr">${nfmt(Math.round(v.deductedIqd))} د.ع</p>`)
        + field('سعر الصرف:', ed ? einp('data-e-rate', ed.rate, 'number') : `<p class="font-medium" dir="ltr">${nfmt(v.rate)} د.ع/$</p>`)
        + field('يعادل ($):', `<p class="font-bold text-green-700" dir="ltr" data-e-eq>${ed && ed.rate > 0 ? `$${(ed.amount / ed.rate).toFixed(2)}` : `$${nfmt(v.amountPaid)}`}</p>`);
    } else if (!v.isUsd && v.deductedUsd > 0) {
      details = field('المبلغ ($):', ed ? einp('data-e-usd', ed.usd, 'number') : `<p class="font-bold text-red-600" dir="ltr">$${nfmt(v.deductedUsd)}</p>`)
        + field('سعر الصرف:', ed ? einp('data-e-rate', ed.rate, 'number') : `<p class="font-medium" dir="ltr">${nfmt(v.rate)} د.ع/$</p>`)
        + field('يعادل (د.ع):', `<p class="font-bold text-green-700" dir="ltr" data-e-eq>${ed && ed.rate > 0 ? `${nfmt(editedIqd(v, ed))} د.ع` : `${nfmt(v.appliedIqd || v.amountPaid)} د.ع`}</p>`);
    } else {
      details = field('المبلغ:', ed ? (v.isUsd ? einp('data-e-usd', ed.usd || '', 'number') : einp('data-e-amount', ed.amount ? nfmt(ed.amount) : '', 'text', 'numeric'))
        : `<p class="font-bold text-green-700" dir="ltr">${v.isUsd ? `$${nfmt(v.amountPaid)}` : `${nfmt(v.appliedIqd || v.amountPaid)} د.ع`}</p>`);
    }
    return `<div class="border rounded-lg p-3 ${ed ? 'border-yellow-400 bg-yellow-50' : color}" data-card="${p.id}">
      <div class="flex items-center justify-between mb-2">
        <div class="flex items-center gap-3"><span class="font-bold text-sm" dir="ltr">#${p.id || idx + 1}</span><span class="text-xs px-2 py-0.5 rounded-full bg-white border">${type}</span></div>
        <div class="flex items-center gap-2"><span class="text-xs text-gray-500" dir="ltr">${dateEN(p.at)} ${timeEN(p.at)}</span>
          ${ed ? `<div class="flex gap-1"><button type="button" data-esave class="p-1 text-green-600 hover:bg-green-100 rounded" title="حفظ">${S.saving ? ic('loader-2', 'w-4 h-4 animate-spin') : ic('check')}</button>
            <button type="button" data-ecancel class="p-1 text-gray-600 hover:bg-gray-100 rounded" title="إلغاء">${ic('x')}</button></div>`
    : `<div class="flex gap-1"><button type="button" data-edit="${p.id}" class="p-1 text-blue-600 hover:bg-blue-50 rounded" title="تعديل">${ic('edit-2', 'w-3.5 h-3.5')}</button>
            <button type="button" data-del="${p.id}" class="p-1 text-red-600 hover:bg-red-50 rounded" title="حذف">${ic('trash-2', 'w-3.5 h-3.5')}</button></div>`}
        </div></div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">${details}
        <div><span class="text-gray-500 text-xs">الصندوق:</span><p class="font-medium">${esc(p.box_name || (v.isDiscount ? '-' : ''))}</p>
          <div class="text-xs text-gray-400 mt-0.5 space-y-0.5">${p.created_by_name ? `<p>أنشأ: ${esc(p.created_by_name)}</p>` : ''}${p.updated_by_name ? `<p>عدّل: ${esc(p.updated_by_name)}</p>` : ''}</div></div>
      </div>
      ${p.notes || ed ? `<div class="mt-2 pt-2 border-t border-gray-200/50">${ed ? `<input type="text" data-e-note value="${esc(ed.note)}" class="w-full px-2 py-1 border border-yellow-400 rounded text-sm" placeholder="ملاحظة...">` : `<p class="text-xs text-gray-500">${esc(p.notes)}</p>`}</div>` : ''}
    </div>`;
  }
  function draw() {
    const t = totals();
    const ti = Number(invoice.total_iqd || 0);
    const tu = Number(invoice.total_usd || 0);
    root.innerHTML = `<div class="bg-gray-50 rounded-lg p-4 grid grid-cols-3 gap-4">
        <div><span class="text-sm text-gray-500">المورد:</span><p class="font-medium">${esc(invoice.supplier_name || '')}</p></div>
        <div><span class="text-sm text-gray-500">إجمالي الفاتورة:</span>${ti > 0 ? `<p class="font-bold text-gray-900" dir="ltr">${nfmt(ti)} د.ع</p>` : ''}${tu > 0 ? `<p class="font-bold text-gray-900" dir="ltr">$${nfmt(tu)}</p>` : ''}</div>
        <div><span class="text-sm text-gray-500">إجمالي المدفوع:</span>${t.iqd > 0 ? `<p class="font-bold text-green-600" dir="ltr">${nfmt(t.iqd)} د.ع</p>` : ''}${t.usd > 0 ? `<p class="font-bold text-green-600" dir="ltr">$${nfmt(t.usd)}</p>` : ''}${!t.iqd && !t.usd ? '<p class="font-bold text-green-600" dir="ltr">0</p>' : ''}</div>
      </div>
      ${S.rows === null ? spinner('md') : !S.rows.length ? '<div class="text-center py-8 text-gray-500">لا توجد دفعات مسجلة لهذه الفاتورة</div>'
    : `<div class="space-y-3">${S.rows.map(card).join('')}
        <div class="border-t-2 border-gray-300 pt-3 flex justify-between items-center"><span class="font-bold text-gray-700">الإجمالي</span>
          <div class="text-left" dir="ltr">${t.iqd > 0 ? `<div class="font-bold text-green-700">${nfmt(t.iqd)} د.ع</div>` : ''}${t.usd > 0 ? `<div class="font-bold text-green-700">$${nfmt(t.usd)}</div>` : ''}${!t.iqd && !t.usd ? '<span class="font-bold text-gray-500">0</span>' : ''}</div></div></div>`}
      <div class="flex justify-end pt-4 border-t">${btn('secondary', 'md', 'إغلاق', 'data-close')}</div>`;
    root.querySelector('[data-close]').addEventListener('click', () => m.close());
    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => startEdit(S.rows.find((x) => x.id === Number(b.dataset.edit)))));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => del(Number(b.dataset.del))));
    const ed = S.editing;
    if (ed) {
      const c = root.querySelector(`[data-card="${ed.id}"]`);
      const p = S.rows.find((x) => x.id === ed.id);
      const v = view(p);
      const eq = c.querySelector('[data-e-eq]');
      const upEq = () => {
        if (!eq) return;
        if (v.isUsd && v.deductedIqd > 0) eq.textContent = ed.rate > 0 ? `$${(ed.amount / ed.rate).toFixed(2)}` : `$${nfmt(v.amountPaid)}`;
        else if (!v.isUsd && v.deductedUsd > 0) eq.textContent = ed.rate > 0 ? `${nfmt(editedIqd(v, ed))} د.ع` : '';
      };
      const a = c.querySelector('[data-e-amount]');
      if (a) a.addEventListener('input', () => { ed.amount = digitsOnly(a.value); a.value = ed.amount ? nfmt(ed.amount) : ''; upEq(); });
      const u = c.querySelector('[data-e-usd]');
      if (u) u.addEventListener('input', () => { ed.usd = Number(u.value) || 0; upEq(); });
      const r = c.querySelector('[data-e-rate]');
      if (r) r.addEventListener('input', () => { ed.rate = Number(r.value) || 0; upEq(); });
      const n = c.querySelector('[data-e-note]');
      if (n) n.addEventListener('input', () => { ed.note = n.value; });
      c.querySelector('[data-ecancel]').addEventListener('click', () => { S.editing = null; draw(); });
      c.querySelector('[data-esave]').addEventListener('click', () => save(p));
    }
  }
  async function save(p) {
    const ed = S.editing;
    if (!ed) return;
    const v = view(p);
    let body = { notes: ed.note };
    if (v.isDiscount) body = { ...body, debt_amount: v.isUsd ? ed.usd : ed.amount };
    else if (v.isUsd && v.deductedIqd > 0 && ed.rate > 0) body = { ...body, cash_amount: ed.amount, rate: ed.rate };
    else if (!v.isUsd && v.deductedUsd > 0 && ed.rate > 0) body = { ...body, cash_amount: ed.usd, rate: ed.rate };
    else if (v.isUsd) body = { ...body, cash_amount: ed.usd };
    else body = { ...body, cash_amount: ed.amount };
    S.saving = true;
    draw();
    try {
      await api.put(`/api/supplier-payments/${p.id}`, body);
      toast('تم تعديل الدفعة بنجاح', 'ok');
      S.editing = null;
      await load();
      if (onChanged) onChanged();
    } catch (_) { /* الرسالة من الخادم */ }
    S.saving = false;
    draw();
  }
  async function del(id) {
    if (!(await twConfirm('هل أنت متأكد من حذف هذه الدفعة؟ سيتم إرجاع المبلغ للصندوق.', { variant: 'danger', confirmText: 'حذف' }))) return;
    try {
      await api.del(`/api/supplier-payments/${id}`);
      toast('تم حذف الدفعة بنجاح', 'ok');
      await load();
      if (onChanged) onChanged();
    } catch (_) { /* الرسالة من الخادم */ }
  }
  async function load() {
    try { S.rows = (await api.get(`/api/purchases/${invoice.id}/payments`)).rows; } catch (_) { S.rows = []; }
    draw();
  }
  draw();
  load();
  return m;
}
