// © 2026 Lava Tools — MIT License (see LICENSE)
// نوافذ المالية بنفس شكل البرنامج الحالي: إيداع، سحب، مصروف، تحويل، صرف عملات، صندوق، تعديل حركة،
// سند قبض، تعديل تحويل، سجل تعديلات الحركة
import { api } from '../api.js';
import { esc, toast } from '../ui.js';
import {
  twModal, twConfirm, btn, busy,
} from '../tw.js';
import {
  ic, fmtAmount, fmtN, fmtDT, selectField, amountInput, bindGrouped, parseNum, currencyToggle, bindCurrencyToggle, EXPENSE_CATEGORIES, typeInfo, mainBox, labelCls, fmtInput, submitBtn,
} from './kit.js';

const footer = (submitLabel, extra = '') => `<div class="flex justify-end gap-3 pt-4">${extra}${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${submitBtn('primary', 'md', submitLabel, 'data-submit')}</div>`;
const accOptions = (accounts, first = 'اختر الحساب') => [{ value: '', label: first }, ...accounts.map((a) => ({ value: a.id, label: a.name }))];
const err = (e) => (e && e.message) || 'حدث خطأ';

// نافذة نموذج: إلغاء + إرسال بحالة تحميل
function formModal({
  title, size = 'md', body, onSubmit, closeOnOverlay = false, onClose,
}) {
  const m = twModal({
    title, size, body: `<form class="space-y-4" data-form>${body}</form>`, closeOnOverlay, onClose,
  });
  const form = m.el.querySelector('[data-form]');
  m.el.querySelector('[data-cancel]')?.addEventListener('click', () => m.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = m.el.querySelector('[data-submit]');
    busy(b, true);
    try {
      const done = await onSubmit(m);
      if (done !== false) m.close();
    } catch (ex) {
      if (ex && ex.message && !ex.status) toast(ex.message, 'err');
    } finally { busy(b, false); }
  });
  return m;
}

// ===== إيداع / سحب =====
function cashModal(kind, { accounts, defaultId, onSaved }) {
  const isDep = kind === 'deposit';
  const target = accounts.find((a) => Number(a.id) === Number(defaultId)) || accounts[0];
  let currency = 'IQD';
  let amount = 0;
  const m = formModal({
    title: isDep ? 'إيداع نقدي' : 'سحب نقدي',
    body: `${selectField('الحساب *', 'data-acc', accOptions(accounts), target ? target.id : '')}
      ${currencyToggle('IQD')}
      <div><label class="${labelCls}">المبلغ *</label>${amountInput('data-amt', 'IQD')}</div>
      <div class="${isDep ? 'bg-cyan-50 border border-cyan-200' : 'bg-red-50 border border-red-200'} rounded-lg p-3 text-center">
        <p class="text-sm ${isDep ? 'text-cyan-600' : 'text-red-600'} mb-1">${isDep ? 'سيتم إيداع' : 'سيتم سحب'}</p>
        <p class="text-xl font-bold ${isDep ? 'text-cyan-700' : 'text-red-700'}" data-prev>0 د.ع</p></div>
      <div><label class="${labelCls}">ملاحظة</label><input type="text" data-note class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="${isDep ? 'وصف الإيداع...' : 'سبب السحب...'}"></div>
      ${footer(isDep ? 'إيداع' : 'سحب')}`,
    onSubmit: async () => {
      const acc = m.el.querySelector('[data-acc]').value;
      if (!acc || amount <= 0) { toast('يرجى ملء جميع الحقول', 'err'); return false; }
      await api.post(`/api/finance/${kind}`, {
        box_id: acc, currency, amount, notes: m.el.querySelector('[data-note]').value,
      });
      toast(isDep ? 'تم الإيداع بنجاح' : 'تم السحب بنجاح', 'ok');
      onSaved();
      return true;
    },
  });
  const prev = () => { m.el.querySelector('[data-prev]').textContent = `${fmtN(amount)} ${currency === 'IQD' ? 'د.ع' : '$'}`; };
  bindGrouped(m.el.querySelector('[data-amt]'), (v) => { amount = v; prev(); });
  bindCurrencyToggle(m.el, (c) => { currency = c; prev(); });
  return m;
}
export const openDeposit = (o) => cashModal('deposit', o);
export const openWithdraw = (o) => cashModal('withdraw', o);

// ===== مصروف تشغيلي =====
export function openExpense({ accounts, defaultId, onSaved }) {
  const target = (defaultId && accounts.find((a) => Number(a.id) === Number(defaultId))) || mainBox(accounts);
  let currency = 'IQD';
  let amount = 0;
  const m = formModal({
    title: 'مصروف تشغيلي',
    body: `${selectField('الحساب *', 'data-acc', accOptions(accounts), target ? target.id : '')}
      ${selectField('نوع المصروف *', 'data-cat', EXPENSE_CATEGORIES, 'OTHER')}
      ${currencyToggle('IQD')}
      <div><label class="${labelCls}">المبلغ *</label>${amountInput('data-amt', 'IQD')}</div>
      <div class="bg-orange-50 border border-orange-200 rounded-lg p-3 text-center"><p class="text-sm text-orange-600 mb-1">سيتم صرف</p>
        <p class="text-xl font-bold text-orange-700" data-prev>0 د.ع</p></div>
      <div><label class="${labelCls}">الوصف *</label><input type="text" data-note class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="تفاصيل المصروف..."></div>
      <p class="text-xs text-orange-600 bg-orange-50 p-2 rounded">⚠️ المصاريف التشغيلية تُخصم من الربح وليس من رأس المال</p>
      ${footer('تسجيل')}`,
    onSubmit: async () => {
      const acc = m.el.querySelector('[data-acc]').value;
      const note = m.el.querySelector('[data-note]').value.trim();
      if (!acc || amount <= 0 || !note) { toast('يرجى ملء جميع الحقول', 'err'); return false; }
      await api.post('/api/finance/expense', {
        box_id: acc, currency, amount, category: m.el.querySelector('[data-cat]').value, notes: note,
      });
      toast('تم تسجيل المصروف', 'ok');
      onSaved();
      return true;
    },
  });
  const prev = () => { m.el.querySelector('[data-prev]').textContent = `${fmtN(amount)} ${currency === 'IQD' ? 'د.ع' : '$'}`; };
  bindGrouped(m.el.querySelector('[data-amt]'), (v) => { amount = v; prev(); });
  bindCurrencyToggle(m.el, (c) => { currency = c; prev(); });
}

// ===== تسديد تاجر (SupplierPaymentModal) =====
export function openSupplierPayment({ accounts, suppliers, onSaved }) {
  let currency = 'IQD';
  let amount = 0;
  const m = formModal({
    title: 'تسديد تاجر',
    body: `${selectField('الصندوق *', 'data-acc', accOptions(accounts, 'اختر الصندوق'), '')}
      ${selectField('التاجر *', 'data-sup', [{ value: '', label: 'اختر التاجر' }, ...suppliers.map((x) => ({ value: x.id, label: x.name }))], '')}
      ${currencyToggle('IQD')}
      <div><label class="${labelCls}">المبلغ *</label>${amountInput('data-amt', 'IQD')}</div>
      <div><label class="${labelCls}">ملاحظة</label><input type="text" data-note class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="ملاحظة اختيارية..."></div>
      <p class="text-xs text-blue-600 bg-blue-50 p-2 rounded">ℹ️ تسديد التاجر يبقى ضمن رأس المال (تحويل أصول)</p>
      ${footer('تسديد')}`,
    onSubmit: async () => {
      const acc = m.el.querySelector('[data-acc]').value;
      const sup = m.el.querySelector('[data-sup]').value;
      if (!acc || !sup || amount <= 0) { toast('يرجى ملء جميع الحقول', 'err'); return false; }
      await api.post('/api/finance/supplier-payment', {
        box_id: acc, supplier_id: sup, currency, amount, notes: m.el.querySelector('[data-note]').value || undefined,
      });
      toast('تم تسديد التاجر بنجاح', 'ok');
      onSaved();
      return true;
    },
  });
  bindGrouped(m.el.querySelector('[data-amt]'), (v) => { amount = v; });
  bindCurrencyToggle(m.el, (c) => { currency = c; });
}

// سطر «آخر حركة» تحت الصندوق المختار
function lastMovementLine(mov) {
  const box = 'mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-md px-2 py-1';
  if (mov === undefined) return `<div class="${box}"><span class="text-gray-400">آخر حركة: …</span></div>`;
  if (mov === null) return `<div class="${box}"><span class="text-gray-400">آخر حركة: لا توجد حركات</span></div>`;
  const t = typeInfo(mov.record_type);
  return `<div class="${box}"><span class="text-gray-400">آخر حركة:</span>
    <span class="px-1.5 py-0.5 rounded-full font-medium ${t.color}">${esc(t.label)}</span>
    <span dir="ltr" class="font-bold ${mov.direction === 'IN' ? 'text-green-600' : 'text-red-600'}">${mov.direction === 'IN' ? '+' : '-'}${fmtAmount(mov.amount, mov.currency_code)}</span>
    <span dir="ltr">${fmtDT(mov.created_at)}</span>${mov.created_by_name ? `<span>· ${esc(mov.created_by_name)}</span>` : ''}
    ${mov.note ? `<span class="truncate max-w-[14rem]" title="${esc(mov.note)}">· ${esc(mov.note)}</span>` : ''}</div>`;
}

// ===== تحويل بين الصناديق =====
export function openTransfer({
  accounts, isAdmin, defaultId, toId, onSaved, onSelection,
}) {
  const active = accounts.filter((a) => a.active);
  const fromAccounts = isAdmin ? active : active.filter((a) => !a.is_private);
  const main = (defaultId && fromAccounts.find((a) => Number(a.id) === Number(defaultId))) || fromAccounts.find((a) => !a.is_private) || fromAccounts[0];
  const priv = (toId && active.find((a) => Number(a.id) === Number(toId))) || active.find((a) => a.is_private && (!main || a.id !== main.id));
  let currency = 'IQD';
  let amount = 0;
  let toTouched = !!toId; // «تحويل إليه» من بطاقة الصندوق: الهدف ثابت
  let curTouched = false;
  const lastCache = {};
  const m = formModal({
    title: 'تحويل بين الصناديق',
    onClose: () => { if (onSelection) onSelection(null, null); },
    body: `<div>${selectField('من حساب *', 'data-from', accOptions(fromAccounts), main ? main.id : '')}<div data-last-from></div></div>
      <div class="flex justify-center -my-2"><button type="button" data-swap class="p-2 rounded-full border border-gray-200 bg-white hover:bg-gray-50 hover:border-primary-300 text-gray-600 hover:text-primary-600 shadow-sm transition-colors" title="عكس الصندوقين" aria-label="عكس الصندوقين">${ic('arrow-up-down')}</button></div>
      <div>${selectField('إلى حساب *', 'data-to', accOptions(active), priv ? priv.id : '')}<div data-auto></div><div data-last-to></div></div>
      ${currencyToggle('IQD')}
      <div><label class="${labelCls}">المبلغ *</label>${amountInput('data-amt', 'IQD')}</div>
      <div><label class="${labelCls}">ملاحظة</label><input type="text" data-note class="w-full px-3 py-2 border border-gray-300 rounded-lg"></div>
      ${footer('تحويل')}`,
    onSubmit: async () => {
      const from = m.el.querySelector('[data-from]').value;
      const to = m.el.querySelector('[data-to]').value;
      if (!from || !to || amount <= 0) { toast('يرجى ملء جميع الحقول', 'err'); return false; }
      if (from === to) { toast('لا يمكن التحويل لنفس الحساب', 'err'); return false; }
      await api.post('/api/finance/transfer', {
        from_box_id: from, to_box_id: to, currency, amount, notes: m.el.querySelector('[data-note]').value,
      });
      toast('تم التحويل بنجاح', 'ok');
      onSaved();
      return true;
    },
  });
  const selFrom = m.el.querySelector('[data-from]');
  const selTo = m.el.querySelector('[data-to]');
  const canSee = (id) => { const a = active.find((x) => Number(x.id) === Number(id)); return !!a && (isAdmin || !a.is_private); };
  const showLast = async (id, slot) => {
    const el = m.el.querySelector(slot);
    if (!id || !canSee(id)) { el.innerHTML = ''; return null; }
    if (!(id in lastCache)) {
      el.innerHTML = lastMovementLine(undefined);
      try { lastCache[id] = await api.get(`/api/finance/movements/last?box_id=${id}`, { quiet: true }); } catch (_) { lastCache[id] = { row: null }; }
    }
    el.innerHTML = lastMovementLine(lastCache[id].row);
    return lastCache[id];
  };
  const sync = () => { if (onSelection) onSelection(Number(selFrom.value) || null, Number(selTo.value) || null); };
  // «إلى حساب» تلقائياً من آخر تحويل على صندوق «من»
  const suggest = async () => {
    m.el.querySelector('[data-auto]').innerHTML = '';
    const X = Number(selFrom.value);
    const d = await showLast(X, '[data-last-from]');
    const t = d && d.last_transfer;
    if (!t || toTouched) { sync(); return; }
    const other = Number(t.from_id) === X ? Number(t.to_id) : Number(t.from_id);
    if (!other || other === X || !active.some((a) => Number(a.id) === other)) { sync(); return; }
    if (!curTouched && (t.currency === 'IQD' || t.currency === 'USD') && t.currency !== currency) m.el.querySelector(`[data-curr="${t.currency}"]`)?.click();
    curTouched = false;
    selTo.value = String(other);
    m.el.querySelector('[data-auto]').innerHTML = `<div class="mt-1 text-xs text-primary-700 bg-primary-50 border border-primary-100 rounded-md px-2 py-1">
      اختير تلقائياً من آخر تحويل: ${esc(t.from_name)} ← ${esc(t.to_name)} · <span dir="ltr">${fmtAmount(t.amount, t.currency)}</span> · <span dir="ltr">${fmtDT(t.at)}</span></div>`;
    showLast(Number(selTo.value), '[data-last-to]');
    sync();
  };
  selFrom.addEventListener('change', () => { suggest(); });
  selTo.addEventListener('change', () => { toTouched = true; m.el.querySelector('[data-auto]').innerHTML = ''; showLast(Number(selTo.value), '[data-last-to]'); sync(); });
  m.el.querySelector('[data-swap]').addEventListener('click', () => {
    if (!isAdmin && selTo.value) {
      const target = active.find((a) => Number(a.id) === Number(selTo.value));
      if (target && target.is_private) { toast('لا يمكن التبديل: الصندوق الخاص غير متاح كمصدر', 'err'); return; }
    }
    const a = selFrom.value;
    selFrom.value = selTo.value;
    selTo.value = a;
    m.el.querySelector('[data-auto]').innerHTML = '';
    showLast(Number(selFrom.value), '[data-last-from]');
    showLast(Number(selTo.value), '[data-last-to]');
    sync();
  });
  bindGrouped(m.el.querySelector('[data-amt]'), (v) => { amount = v; });
  bindCurrencyToggle(m.el, (c) => { currency = c; curTouched = true; });
  showLast(Number(selTo.value), '[data-last-to]');
  suggest();
  return m;
}

// ===== صرف عملات =====
export function openExchange({
  accounts, isAdmin, defaultId, rate, onSaved,
}) {
  const usable = accounts.filter((a) => a.active && (isAdmin || !a.is_private));
  const target = (defaultId && usable.find((a) => Number(a.id) === Number(defaultId))) || mainBox(usable);
  let from = 'USD';
  let fromAmount = 0;
  let toOverride = null;
  let iqdTyped = false; // الدينار المكتوب باليد لا يعيد البرنامج حسابه
  let exRate = Number(rate) || 1480;
  let flex = false;
  const m = formModal({
    title: '💱 صرف عملات',
    body: `<div><label class="${labelCls}">الصندوق *</label><select data-acc class="w-full px-3 py-2 border border-gray-300 rounded-lg" required>
        <option value="">اختر الصندوق</option>${usable.map((a) => `<option value="${a.id}" ${target && a.id === target.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
      <div data-bal></div>
      <div class="flex items-center gap-1 md:gap-2">
        <div class="flex-1 w-full min-w-0"><label class="${labelCls}">من</label><select data-from class="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm md:text-base"><option value="USD">🇺🇸 دولار</option><option value="IQD">🇮🇶 دينار</option></select></div>
        <button type="button" data-swap class="mt-6 p-1.5 md:p-2 bg-gray-100 hover:bg-gray-200 rounded-full shrink-0">⇄</button>
        <div class="flex-1 w-full min-w-0"><label class="${labelCls}">إلى</label><select data-to class="w-full px-2 py-2 border border-gray-300 rounded-lg text-sm md:text-base"><option value="IQD">🇮🇶 دينار</option><option value="USD">🇺🇸 دولار</option></select></div>
      </div>
      <div><label class="${labelCls}" data-amt-lbl>المبلغ (USD) *</label><div data-from-amt></div><div data-avail></div></div>
      <div><div class="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-1 gap-2"><label class="block text-sm font-medium text-gray-700">سعر الصرف (1 USD = ? IQD) *</label>
        <label class="flex items-center gap-1.5 cursor-pointer select-none"><input type="checkbox" data-flex class="rounded border-gray-300 text-cyan-600 w-4 h-4"><span class="text-xs text-gray-500">صرف غير ثابت</span></label></div>
        <input type="text" inputmode="decimal" data-rate class="w-full px-3 py-2 border border-gray-300 rounded-lg" value="${esc(fmtInput(exRate))}" required></div>
      <div class="bg-cyan-50 p-4 rounded-lg"><label class="block text-sm text-cyan-600 mb-2 text-center">ستحصل على</label><div data-to-amt></div></div>
      <div><label class="${labelCls}">ملاحظة</label><input type="text" data-note class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="ملاحظة اختيارية..."></div>
      <div class="flex flex-col sm:flex-row gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel', 'flex-1 w-full order-2 sm:order-1')}${submitBtn('primary', 'md', '💱 تحويل العملات', 'data-submit', 'flex-1 w-full order-1 sm:order-2')}</div>`,
    onSubmit: async () => {
      const acc = m.el.querySelector('[data-acc]').value;
      if (!acc || !fromAmount || toOverride === 0 || exRate <= 0) { toast('يرجى ملء جميع الحقول بشكل صحيح', 'err'); return false; }
      const to = from === 'USD' ? 'IQD' : 'USD';
      const r = await api.post('/api/finance/exchange', {
        box_id: acc, from_currency: from, from_amount: fromAmount, rate: exRate, to_amount: toOverride, notes: m.el.querySelector('[data-note]').value,
      });
      toast(`تم تحويل ${fmtN(fromAmount)} ${from} إلى ${fmtN(r.to_amount)} ${to}`, 'ok');
      onSaved();
      return true;
    },
  });
  const calcTo = (v) => (from === 'USD' ? Math.round(v * exRate) : Math.round((v / exRate) * 100) / 100);
  const calcFrom = (v) => (from === 'USD' ? Math.round((v / exRate) * 100) / 100 : Math.round(v * exRate));
  const fromBox = m.el.querySelector('[data-from-amt]');
  const toBox = m.el.querySelector('[data-to-amt]');
  const setFlexRate = () => {
    const raw = from === 'USD' ? Math.abs(toOverride) / Math.abs(fromAmount) : Math.abs(fromAmount) / Math.abs(toOverride);
    exRate = Math.round(raw * 1e6) / 1e6;
    m.el.querySelector('[data-rate]').value = fmtInput(exRate);
  };
  const renderAmounts = () => {
    fromBox.innerHTML = amountInput('data-fa', from, fromAmount, `أدخل المبلغ بـ ${from}`);
    const to = from === 'USD' ? 'IQD' : 'USD';
    toBox.innerHTML = amountInput('data-ta', to, toOverride !== null ? toOverride : calcTo(fromAmount));
    m.el.querySelector('[data-amt-lbl]').textContent = `المبلغ (${from}) *`;
    bindGrouped(fromBox.querySelector('[data-fa]'), (v) => {
      fromAmount = v;
      if (from === 'USD' && iqdTyped && toOverride) {
        if (flex && v) setFlexRate();
        return;
      }
      if (from === 'IQD') iqdTyped = !!v;
      toOverride = null;
      toBox.querySelector('[data-ta]').value = fmtInput(calcTo(v));
    });
    bindGrouped(toBox.querySelector('[data-ta]'), (v) => {
      toOverride = v;
      if (from === 'USD') iqdTyped = !!v;
      if (flex && fromAmount && v) setFlexRate();
      else if (!flex && !(from === 'IQD' && iqdTyped)) {
        fromAmount = calcFrom(v);
        fromBox.querySelector('[data-fa]').value = fmtInput(fromAmount);
      }
    });
    renderBal();
  };
  const renderBal = () => {
    const a = usable.find((x) => String(x.id) === m.el.querySelector('[data-acc]').value);
    m.el.querySelector('[data-bal]').innerHTML = a ? `<div class="bg-gray-50 p-3 rounded-lg text-sm">
      <div class="flex justify-between mb-1"><span class="text-gray-500">رصيد IQD:</span><span class="font-bold">${fmtN(a.balance_iqd || 0)} د.ع</span></div>
      <div class="flex justify-between"><span class="text-gray-500">رصيد USD:</span><span class="font-bold">$${fmtN(a.balance_usd || 0)}</span></div></div>` : '';
    const avail = a ? Number(from === 'USD' ? a.balance_usd : a.balance_iqd) || 0 : 0;
    m.el.querySelector('[data-avail]').innerHTML = avail > 0 ? `<p class="text-xs text-gray-500 mt-1">المتاح: ${fmtN(avail)} ${from}
      <button type="button" data-all class="text-blue-600 mr-2 hover:underline">(استخدام الكل)</button></p>` : '';
    m.el.querySelector('[data-all]')?.addEventListener('click', () => { fromAmount = avail; toOverride = null; iqdTyped = from === 'IQD'; renderAmounts(); });
  };
  m.el.querySelector('[data-acc]').addEventListener('change', renderBal);
  const setFrom = (v) => {
    from = v;
    m.el.querySelector('[data-from]').value = from;
    m.el.querySelector('[data-to]').value = from === 'USD' ? 'IQD' : 'USD';
    toOverride = null;
    iqdTyped = false;
    renderAmounts();
  };
  m.el.querySelector('[data-from]').addEventListener('change', (e) => setFrom(e.target.value));
  m.el.querySelector('[data-to]').addEventListener('change', (e) => setFrom(e.target.value === 'USD' ? 'IQD' : 'USD'));
  m.el.querySelector('[data-swap]').addEventListener('click', () => setFrom(from === 'USD' ? 'IQD' : 'USD'));
  const rateEl = m.el.querySelector('[data-rate]');
  bindGrouped(rateEl, (v) => { exRate = v || 0; if (toOverride === null) toBox.querySelector('[data-ta]').value = fmtInput(calcTo(fromAmount)); });
  rateEl.addEventListener('blur', () => { rateEl.value = fmtInput(exRate); });
  m.el.querySelector('[data-flex]').addEventListener('change', (e) => {
    flex = e.target.checked;
    rateEl.readOnly = flex;
    rateEl.classList.toggle('bg-gray-100', flex); rateEl.classList.toggle('text-gray-500', flex);
    if (!flex) { toOverride = null; renderAmounts(); }
  });
  renderAmounts();
}

// ===== إضافة / تعديل صندوق =====
const ACCOUNT_TYPES = [
  { value: 'CASH', label: '💵 نقدي' },
  { value: 'BANK', label: '🏦 بنك' },
  { value: 'CARD', label: '💳 بطاقة' },
  { value: 'OTHER', label: '📦 آخر' },
];
export function openAccount({ account, onSaved }) {
  const a = account || {};
  const m = formModal({
    title: account ? 'تعديل صندوق' : 'إضافة صندوق جديد',
    closeOnOverlay: true,
    body: `<div><label class="${labelCls}">اسم الصندوق *</label><input type="text" data-name value="${esc(a.name || '')}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="مثال: صندوق المبيعات"></div>
      ${selectField('نوع الصندوق *', 'data-type', ACCOUNT_TYPES, a.account_type || 'CASH')}
      <div class="flex items-center gap-2"><input type="checkbox" id="fin-private" data-private ${a.is_private ? 'checked' : ''} class="w-4 h-4 text-primary-600 rounded">
        <label for="fin-private" class="text-sm font-medium text-gray-700">🔒 صندوق خاص (للأدمن فقط)</label></div>
      <p class="text-xs text-blue-600 bg-blue-50 p-2 rounded ${a.is_private ? '' : 'hidden'}" data-private-note>ℹ️ الصندوق الخاص: الموظفون يمكنهم التحويل إليه فقط، لا يمكنهم رؤية رصيده أو السحب منه</p>
      ${account ? `<div class="flex items-center gap-2"><input type="checkbox" id="fin-active" data-active ${a.active ? 'checked' : ''} class="w-4 h-4 text-primary-600 rounded">
        <label for="fin-active" class="text-sm font-medium text-gray-700">صندوق نشط</label></div>
        <p class="text-xs text-red-600 bg-red-50 p-2 rounded ${a.active ? 'hidden' : ''}" data-active-note>⚠️ تعطيل الصندوق سيمنع استخدامه في العمليات الجديدة</p>` : ''}
      ${footer(account ? 'حفظ التعديلات' : 'إنشاء')}`,
    onSubmit: async () => {
      const name = m.el.querySelector('[data-name]').value.trim();
      if (!name) { toast('يرجى إدخال اسم الصندوق', 'err'); return false; }
      const body = { name, account_type: m.el.querySelector('[data-type]').value, is_private: m.el.querySelector('[data-private]').checked };
      if (account) {
        body.is_active = m.el.querySelector('[data-active]').checked;
        await api.put(`/api/finance/boxes/${account.id}`, body);
        toast('تم تحديث الصندوق', 'ok');
      } else {
        await api.post('/api/finance/boxes', body);
        toast('تم إنشاء الصندوق', 'ok');
      }
      onSaved();
      return true;
    },
  });
  m.el.querySelector('[data-private]').addEventListener('change', (e) => m.el.querySelector('[data-private-note]').classList.toggle('hidden', !e.target.checked));
  m.el.querySelector('[data-active]')?.addEventListener('change', (e) => m.el.querySelector('[data-active-note]').classList.toggle('hidden', e.target.checked));
}

// ===== تعديل / حذف حركة مالية =====
const MOV_TYPES = {
  SALE_RECEIPT: 'سند قبض', REFUND: 'فرق فاتورة', SUPPLIER_PAYMENT: 'تسديد مجهز', EXPENSE: 'مصاريف', ADVANCE: 'عربون', DEPOSIT: 'إيداع', WITHDRAW: 'سحب', OPENING: 'رصيد افتتاحي',
};
export async function deleteMovement(mov, onSaved) {
  let msg = 'هل أنت متأكد من حذف هذه الحركة؟ سيتم إرجاع المبلغ للصندوق.';
  try {
    const l = await api.get(`/api/finance/movements/${mov.id}/link`, { quiet: true });
    if (l.kind === 'transfer') msg = `هذه الحركة جزء من تحويل${l.counter_box ? ` (${l.counter_box})` : ''} — سيُحذف التحويل كاملاً ويرجع المبلغ للصندوق المصدر.`;
    else if (l.kind === 'customer_payment') msg = 'هذه دفعة زبون (نقطة البيع) — ستُحذف الدفعة وترجع ذمة الزبون، ويرجع المبلغ للصندوق.';
    else if (l.kind === 'supplier_payment') msg = 'هذه دفعة تاجر — ستُحذف الدفعة من حساب التاجر وترجع حالة فواتيره، ويرجع المبلغ للصندوق.';
    else if (l.kind === 'commitment_payment') msg = 'هذه دفعة التزام — ستُحذف من سجل دفعات الالتزام ويرجع المبلغ للصندوق.';
    else if (l.kind === 'landed') msg = 'هذا مصروف موزّع على كلفة بضاعة فاتورة شراء — سيُعكس التوزيع عن الكلفة ويرجع المبلغ للصندوق.';
  } catch (_) { /* رسالة عامة */ }
  if (!(await twConfirm(msg, { variant: 'danger', confirmText: 'حذف' }))) return false;
  await api.del(`/api/finance/movements/${mov.id}`);
  toast('تم حذف الحركة', 'ok');
  onSaved();
  return true;
}

export async function openMovement({
  mov, accounts, isAdmin, onSaved,
}) {
  let users = [];
  if (isAdmin) { try { users = (await api.get('/api/users/brief', { quiet: true })).users || []; } catch (_) { users = []; } }
  const linked = !!(mov.counter_tx_id || mov.ref_type);
  let amount = Number(mov.amount) || 0;
  const typeRow = isAdmin && !linked
    ? `<div class="flex justify-between items-center"><span class="text-gray-500">النوع:</span><select data-type class="px-2 py-1 border border-gray-300 rounded-lg text-sm font-medium">
        ${Object.entries(MOV_TYPES).map(([k, l]) => `<option value="${k}" ${k === mov.record_type ? 'selected' : ''}>${l}</option>`).join('')}
        ${MOV_TYPES[mov.record_type] ? '' : `<option value="${esc(mov.record_type)}" selected>${esc(typeInfo(mov.record_type).label)}</option>`}</select></div>
      <div class="flex justify-between items-center ${mov.record_type === 'EXPENSE' ? '' : 'hidden'}" data-cat-row><span class="text-gray-500">تصنيف المصروف:</span>
        <select data-cat class="px-2 py-1 border border-gray-300 rounded-lg text-sm font-medium">${EXPENSE_CATEGORIES.map((c) => `<option value="${c.value}" ${c.value === (mov.expense_category || 'OTHER') ? 'selected' : ''}>${c.label}</option>`).join('')}</select></div>`
    : `<div class="flex justify-between"><span class="text-gray-500">النوع:</span><span class="font-medium">${esc(MOV_TYPES[mov.record_type] || typeInfo(mov.record_type).label)}</span></div>`;
  const m = formModal({
    title: isAdmin ? 'تعديل حركة مالية' : 'تعديل الملاحظة',
    closeOnOverlay: true,
    body: `<div class="bg-gray-50 p-3 rounded-lg space-y-2">${typeRow}
        <div class="flex justify-between items-center"><span class="text-gray-500">الصندوق:</span>${isAdmin && accounts.length
    ? `<select data-box class="px-2 py-1 border border-gray-300 rounded-lg text-sm font-medium">${accounts.map((a) => `<option value="${a.id}" ${Number(a.id) === Number(mov.cash_account_id) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`
    : `<span class="font-medium">${esc(mov.cash_account_name || '')}</span>`}</div>
        <div class="flex justify-between items-center"><span class="text-gray-500">الموظف:</span>${isAdmin && users.length
    ? `<select data-user class="px-2 py-1 border border-gray-300 rounded-lg text-sm font-medium">${users.map((u) => `<option value="${u.id}" ${Number(u.id) === Number(mov.created_by) ? 'selected' : ''}>${esc(u.full_name || u.username)}</option>`).join('')}</select>`
    : `<span class="font-medium">${esc(mov.created_by_name || '-')}</span>`}</div>
        <div class="flex justify-between"><span class="text-gray-500">الاتجاه:</span><span class="font-medium ${mov.direction === 'IN' ? 'text-green-600' : 'text-red-600'}">${mov.direction === 'IN' ? 'دخول' : 'خروج'}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">المبلغ:</span><span class="font-medium ${mov.direction === 'IN' ? 'text-green-600' : 'text-red-600'}">${fmtAmount(mov.amount, mov.currency_code)}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">التاريخ:</span><span class="font-medium">${esc(fmtDT(mov.created_at))}</span></div>
      </div>
      ${isAdmin ? `<div><label class="${labelCls}">المبلغ *</label>${amountInput('data-amt', mov.currency_code, amount)}</div>
        <div data-prev class="text-center p-2 rounded-lg text-sm font-medium ${mov.direction === 'IN' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}"></div>` : ''}
      <div><label class="${labelCls}">الملاحظة</label><input type="text" data-note value="${esc(mov.note || '')}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="ملاحظة..."></div>
      ${isAdmin ? '<p class="text-xs text-orange-600 bg-orange-50 p-2 rounded">⚠️ تعديل الحركة سيؤثر على رصيد الصندوق تلقائياً</p>' : ''}
      <div class="flex justify-between pt-4">${isAdmin ? btn('danger', 'md', 'حذف', 'data-del') : ''}
        <div class="flex gap-3 ${!isAdmin ? 'w-full justify-end' : ''}">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${submitBtn('primary', 'md', 'حفظ التعديلات', 'data-submit')}</div></div>`,
    onSubmit: async () => {
      const body = { note: m.el.querySelector('[data-note]').value.trim() };
      if (isAdmin) {
        body.amount = amount;
        const tp = m.el.querySelector('[data-type]');
        if (tp && tp.value !== mov.record_type) body.record_type = tp.value;
        const cat = m.el.querySelector('[data-cat]');
        if (cat && (tp ? tp.value : mov.record_type) === 'EXPENSE') body.expense_category = cat.value;
        const bx = m.el.querySelector('[data-box]');
        if (bx && Number(bx.value) !== Number(mov.cash_account_id)) body.cash_account_id = Number(bx.value);
        const us = m.el.querySelector('[data-user]');
        if (us && Number(us.value) !== Number(mov.created_by)) body.created_by = Number(us.value);
      }
      await api.put(`/api/finance/movements/${mov.id}`, body);
      toast('تم تحديث الحركة', 'ok');
      onSaved();
      return true;
    },
  });
  if (isAdmin) {
    const prev = () => { m.el.querySelector('[data-prev]').textContent = amount > 0 ? `${mov.direction === 'IN' ? 'سيتم إيداع' : 'سيتم خصم'} ${fmtAmount(amount, mov.currency_code)}` : ''; };
    bindGrouped(m.el.querySelector('[data-amt]'), (v) => { amount = v; prev(); });
    prev();
    m.el.querySelector('[data-type]')?.addEventListener('change', (e) => m.el.querySelector('[data-cat-row]').classList.toggle('hidden', e.target.value !== 'EXPENSE'));
    m.el.querySelector('[data-del]').addEventListener('click', async () => {
      const b = m.el.querySelector('[data-del]');
      busy(b, true);
      try { if (await deleteMovement(mov, onSaved)) m.close(); } finally { busy(b, false); }
    });
  }
}

// ===== سجل تعديلات حركة =====
export async function openMovementAudit(id) {
  const m = twModal({ title: '📋 سجل التعديلات', size: 'lg', body: '<div class="flex justify-center py-8" data-l></div>' });
  let rows = [];
  try { rows = (await api.get(`/api/finance/movements/${id}/audit`)).rows || []; } catch (_) { rows = []; }
  m.body.innerHTML = rows.length ? `<div class="space-y-4">${rows.map((a, i) => `<div class="border rounded-lg p-4 bg-gray-50">
      <div class="flex justify-between items-start mb-3"><div class="flex items-center gap-2">
        <span class="${a.action === 'DELETE' ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-700'} px-2 py-1 rounded text-xs font-medium">${a.action === 'DELETE' ? 'حذف' : `تعديل #${rows.length - i}`}</span>
        <span class="text-gray-500 text-sm">${esc(fmtDT(a.changed_at))}</span></div>
        <span class="text-gray-600 text-sm">بواسطة: <span class="font-medium">${esc(a.changed_by_name || 'غير معروف')}</span></span></div>
      <div class="grid grid-cols-2 gap-4">
        ${Number(a.old_amount) !== Number(a.new_amount) ? `<div class="bg-red-50 p-3 rounded-lg"><div class="text-red-600 text-xs mb-1">المبلغ القديم</div><div class="font-bold text-red-700">${fmtN(a.old_amount)}</div></div>
          <div class="bg-green-50 p-3 rounded-lg"><div class="text-green-600 text-xs mb-1">المبلغ الجديد</div><div class="font-bold text-green-700">${a.new_amount === null ? '-' : fmtN(a.new_amount)}</div></div>` : ''}
        ${(a.old_note || '') !== (a.new_note || '') && a.action !== 'DELETE' ? `<div class="bg-gray-100 p-3 rounded-lg"><div class="text-gray-600 text-xs mb-1">الملاحظة القديمة</div><div class="text-gray-700">${esc(a.old_note || '-')}</div></div>
          <div class="bg-blue-50 p-3 rounded-lg"><div class="text-blue-600 text-xs mb-1">الملاحظة الجديدة</div><div class="text-blue-700">${esc(a.new_note || '-')}</div></div>` : ''}
      </div></div>`).join('')}</div>` : '<div class="text-center py-8 text-gray-500">لا توجد تعديلات مسجلة</div>';
}

// ===== سند قبض =====
export function openReceipt({ receipt, isAdmin, onSaved }) {
  const isRefund = !!receipt.is_refund;
  const curAmount = Math.abs(Number(receipt.currency === 'USD' ? receipt.amount_currency : receipt.amount_iqd) || 0);
  const m = formModal({
    title: 'تعديل سند قبض',
    closeOnOverlay: true,
    body: `<div class="bg-gray-50 p-3 rounded-lg space-y-2">
        <div class="flex justify-between"><span class="text-gray-500">رقم السند:</span><span class="font-medium">#${receipt.receipt_number}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">الزبون:</span><span class="font-medium">${esc(receipt.customer_name || '-')}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">الصندوق:</span><span class="font-medium">${esc(receipt.cash_account_name || '-')}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">النوع:</span><span class="font-medium ${isRefund ? 'text-red-600' : 'text-green-600'}">${isRefund ? 'فرق فاتورة' : 'قبض'}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">التاريخ:</span><span class="font-medium">${esc(fmtDT(receipt.created_at))}</span></div></div>
      <div><label class="${labelCls}">المبلغ *${receipt.currency === 'USD' ? ' ($)' : ''}</label><input type="number" data-amt value="${curAmount}" ${receipt.currency === 'USD' ? 'step="any" min="0.01"' : 'min="1"'} class="w-full px-3 py-2 border border-gray-300 rounded-lg"></div>
      <div><label class="${labelCls}">الملاحظة</label><input type="text" data-note value="${esc(receipt.note || '')}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="ملاحظة..."></div>
      <p class="text-xs text-orange-600 bg-orange-50 p-2 rounded">⚠️ تعديل السند يغيّر رصيد الصندوق وحساب الزبون</p>
      <div class="flex justify-between pt-4"><div class="flex gap-2">${btn('danger', 'md', '🗑️ حذف', 'data-del')}</div>
        <div class="flex gap-3">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${submitBtn('primary', 'md', 'حفظ التعديلات', 'data-submit')}</div></div>`,
    onSubmit: async () => {
      const v = Number(m.el.querySelector('[data-amt]').value);
      if (!(v > 0)) { toast('يرجى إدخال مبلغ صحيح', 'err'); return false; }
      const note = m.el.querySelector('[data-note]').value.trim();
      // عبر حركة الصندوق ⇐ يُسجَّل بسجل التعديلات ويتزامن السند (وإلا مسار نقطة البيع)
      if (receipt.cash_tx_id) await api.put(`/api/finance/movements/${receipt.cash_tx_id}`, { amount: v, note });
      else await api.put(`/api/pos/payments/${receipt.id}`, { amount: v, notes: note });
      toast('تم تحديث السند', 'ok');
      onSaved();
      return true;
    },
  });
  m.el.querySelector('[data-del]').addEventListener('click', async () => {
    if (!(await twConfirm('هل أنت متأكد من حذف هذا السند؟ يُلغى من الصندوق ويرجع المبلغ ديناً على الزبون.', { variant: 'danger', confirmText: 'حذف' }))) return;
    if (receipt.cash_tx_id) await api.del(`/api/finance/movements/${receipt.cash_tx_id}`);
    else await api.del(`/api/pos/payments/${receipt.id}`);
    toast('تم حذف السند', 'ok');
    m.close(); onSaved();
  });
}

// ===== تعديل تحويل =====
export function openTransferEdit({ transfer, isAdmin, onSaved }) {
  const m = formModal({
    title: `تعديل تحويل #${transfer.transfer_number}`,
    closeOnOverlay: true,
    body: `<div class="bg-gray-50 p-3 rounded-lg text-sm space-y-1">
        <div class="flex justify-between"><span class="text-gray-500">من:</span><span class="font-medium">${esc(transfer.from_account_name)}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">إلى:</span><span class="font-medium">${esc(transfer.to_account_name)}</span></div>
        <div class="flex justify-between"><span class="text-gray-500">العملة:</span><span class="font-medium">${transfer.currency_code === 'USD' ? 'دولار' : 'دينار'}</span></div></div>
      <div><label class="${labelCls}">المبلغ *</label><input type="number" data-amt value="${Number(transfer.amount)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg">
        <p class="text-xs text-gray-500 mt-1">يمكن إدخال قيم موجبة أو سالبة</p></div>
      <div><label class="${labelCls}">الملاحظة</label><input type="text" data-note value="${esc(transfer.note || '')}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="ملاحظة..."></div>
      <p class="text-xs text-orange-600 bg-orange-50 p-2 rounded">⚠️ تعديل التحويل سيؤثر على رصيد الصندوقين (المصدر والوجهة)</p>
      <div class="flex justify-between pt-4">${isAdmin ? btn('danger', 'md', '🗑️ حذف', 'data-del') : '<span></span>'}
        <div class="flex gap-3">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${submitBtn('primary', 'md', 'حفظ التعديلات', 'data-submit')}</div></div>`,
    onSubmit: async () => {
      await api.put(`/api/finance/transfers/${transfer.id}`, { amount: Number(m.el.querySelector('[data-amt]').value), note: m.el.querySelector('[data-note]').value });
      toast('تم تعديل التحويل بنجاح', 'ok');
      onSaved();
      return true;
    },
  });
  m.el.querySelector('[data-del]')?.addEventListener('click', async () => {
    if (!(await twConfirm('هل أنت متأكد من حذف هذا التحويل؟ سيتم إرجاع المبلغ للصندوق المصدر.', { variant: 'danger', confirmText: 'حذف' }))) return;
    await api.del(`/api/finance/transfers/${transfer.id}`);
    toast('تم حذف التحويل بنجاح', 'ok');
    m.close(); onSaved();
  });
}

export { parseNum };
