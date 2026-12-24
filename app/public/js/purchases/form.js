// © 2026 Lava Tools — MIT License (see LICENSE)
// فاتورة شراء جديدة / تعديل فاتورة — نفس نموذج البرنامج الحالي:
// المورد بالبحث وخصمه التلقائي، كود الاستلام، الملاحظة، سعر الصرف، نوع الفاتورة (تدقيق مخزني/إدخال مباشر/مسودة)،
// البنود (بحث المواد وغير المفعّلة، كرتون/قطعة، التعبئة، العملة، سعر الوحدة والكارتون، الخصم)،
// النسخ (نسخ / نسخ جزئي / نسخ كلفة)، منتج جديد، حذف مادة مع إيقافها، وسؤال الطباعة بعد الإنشاء.
import { api } from '../api.js';
import { esc, toast } from '../ui.js';
import {
  twModal, btn, btnCls, busy, twConfirm,
} from '../tw.js';
import {
  ic, money, store, balanceOf, loadProducts, loadRate, loadWarehouses, computeShortage, writeClip, printHtml, nfmt, decVal, mainWarehouse,
} from './util.js';
import { itemToRow } from './details.js';

const blank = () => ({
  product_id: '', product_name: '', product_sku: '', supplier_code: '', qty: 1, pack_size: 1, unit_cost: 0, carton_cost: 0, currency: 'IQD', is_piece_purchase: false, pieces_qty: 0,
});

// خصم المورد التلقائي
function supplierAutoDiscount(supplierId) {
  if (!supplierId) return 0;
  const s = store.suppliers.find((x) => Number(x.id) === Number(supplierId));
  const pct = Number(s && s.auto_discount_pct) || 0;
  return pct > 0 && pct < 100 ? pct : 0;
}
// السعر قبل خصم المورد: سعر المادة المحفوظ صافٍ، فنرجّعه لما قبل الخصم حتى يطلع الصافي نفسه
function grossUpForDiscount(net, pct, currency) {
  const f = 1 - pct / 100;
  if (!(net > 0) || !(pct > 0) || f <= 0) return net;
  return currency === 'USD' ? Math.round((net / f) * 10000) / 10000 : Math.ceil(net / f - 1e-6);
}
function applyAutoDiscount(row, pct) {
  const currency = row.currency === 'USD' ? 'USD' : 'IQD';
  const pack = Math.max(1, Number(row.pack_size) || 1);
  const baseCarton = Number(row._base_carton) || 0;
  const carton = grossUpForDiscount(baseCarton, pct, currency);
  return {
    ...row, carton_cost: carton, unit_cost: carton === baseCarton ? (Number(row._base_unit) || 0) : carton / pack, discount_percent: pct, _auto_disc: pct,
  };
}
// صافي السطر مثل ما ينحفظ: الدينار بخصم = floor(السعر × (1 − الخصم)) × الكمية
function lineNetAmount(price, qty, pct, currency) {
  const factor = Math.max(0, 1 - pct / 100);
  if (pct > 0 && currency !== 'USD') return Math.floor(price * factor + 1e-9) * qty;
  return price * qty * factor;
}
// مضاعف الكرتون الجزئي من اسم المنتج مثل «(2ك)» أو «(1/2ك)»
function qtyMultiplier(name) {
  const toEn = (s) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const match = String(name || '').match(/\(([\d٠-٩/]+)ك\)/);
  if (!match) return 1;
  const val = toEn(match[1]);
  if (val.includes('/')) { const [n, d] = val.split('/').map(Number); return d ? n / d : 1; }
  return Number(val) || 1;
}
const cleanName = (name) => String(name || '').replace(/\s*\([\d/]+ك\)/g, '').trim();

export async function invoiceFormModal({
  isAdmin, editInvoice = null, initialSupplierId = '', initialItems = null, onSaved, onPrinted,
  host = null, draft = null, onTitle, onCancel, onClose, // داخل تبويب: العنصر المضيف والمسودة
}) {
  const isEdit = !!editInvoice;
  await Promise.all([loadProducts(true), loadWarehouses(), loadRate()]);
  const S = {
    supplierId: '', supSearch: '', supOpen: false, note: '', receiptCode: '', rate: store.rate || 1500,
    type: 'confirmed_pending', wh: '', items: [blank()], terms: {}, results: {}, showInactive: {}, saving: false,
  };
  if (!isEdit) { // النوع المقترح من الإعدادات (غير المحدد = إدخال مباشر)، ويبقى قابلاً للتغيير بالفاتورة نفسها
    let st = { purchase_entry_type: 'confirmed_pending' };
    try { st = (await api.get('/api/settings', { quiet: true })).settings; } catch (_) { /* تعذّرت القراءة: التدقيق أسلم */ }
    const def = store.warehouses.find((w) => String(w.id) === String(st.default_warehouse_id)) || mainWarehouse();
    S.wh = def ? def.id : '';
    if (isAdmin && st.purchase_entry_type !== 'confirmed_pending') S.type = 'confirmed_direct';
  }
  const activeProducts = () => (store.products || []).filter((p) => p.is_active);
  const supplierCodeOf = (sid) => { const s = store.suppliers.find((x) => x.id === Number(sid)); return s ? (s.supplier_code || s.code || '') : ''; };
  if (isEdit) {
    S.supplierId = editInvoice.supplier_id;
    S.receiptCode = String(editInvoice.receipt_code || '');
    S.note = String(editInvoice.notes || '');
    S.type = editInvoice.warehouse_id ? 'confirmed_direct' : 'confirmed_pending';
    S.wh = editInvoice.warehouse_id || (mainWarehouse() ? mainWarehouse().id : '');
    if (!editInvoice.is_base || (editInvoice.items || []).length) S.rate = Number(editInvoice.usd_rate) || S.rate;
    S.items = [...(editInvoice.items || []).map((it) => itemToRow(it, true)), blank()];
  } else if (initialItems && initialItems.length) {
    S.supplierId = initialSupplierId || '';
    const pct = supplierAutoDiscount(S.supplierId);
    S.items = [...initialItems.map((it) => (Number(it.discount_percent) > 0 ? it : applyAutoDiscount({
      ...it, _base_unit: Number(it.unit_cost) || 0, _base_carton: Number(it.carton_cost) || 0, _auto_price: true,
    }, pct))), blank()];
  }
  // العمل غير المحفوظ (للتبويبات)
  const core = () => ({
    supplierId: S.supplierId, note: S.note, receiptCode: S.receiptCode, rate: S.rate, type: S.type, wh: S.wh, items: S.items,
  });
  const base = JSON.stringify(core());
  if (draft) {
    const now = new Map((isEdit ? editInvoice.items : []).map((it) => [it.id, Number(it.qty_received) || 0]));
    const { base: was, ...d } = draft;
    Object.assign(S, d, { items: d.items.map((it) => (!it.id ? it : now.has(it.id) ? { ...it, _received: now.get(it.id) } : { ...it, id: undefined })) });
    if (isEdit && was !== base) toast('تغيّرت هذه الفاتورة بعد تعديلك غير المحفوظ — راجعها قبل الحفظ', 'err');
  }
  const snapshot = () => {
    const dirty = isEdit ? JSON.stringify(core()) !== base : S.items.some((i) => i.product_id) || !!S.supplierId || !!S.note.trim() || !!S.receiptCode.trim();
    return dirty ? { ...core(), base: isEdit ? base : '' } : null;
  };
  const autoDiscPct = () => supplierAutoDiscount(S.supplierId);
  if (host) host.innerHTML = '<form class="space-y-4 pf-form" data-form novalidate></form>';
  const m = host ? { body: host, close: onClose } : twModal({
    title: isEdit && editInvoice.is_base ? 'الفاتورة الأساسية' : isEdit ? `تعديل فاتورة شراء #${editInvoice.invoice_number}` : 'فاتورة شراء جديدة', size: '4xl', closeOnOverlay: false, closeOnEscape: false, body: '<form class="space-y-4 max-h-[75vh] overflow-y-auto px-1" data-form novalidate></form>',
  });
  const form = m.body.querySelector('[data-form]');
  const isMobile = () => (host ? (host.clientWidth || window.innerWidth) < 900 : window.innerWidth < 1024);

  // تغيير المورد: السطر خصمه تلقائي يأخذ نسبة المورد الجديد (السعر المكتوب باليد يبقى)
  const reapplyAuto = () => {
    const pct = autoDiscPct();
    S.items = S.items.map((row) => {
      if (!row.product_id || row._auto_disc === undefined) return row;
      return row._auto_price ? applyAutoDiscount(row, pct) : { ...row, discount_percent: pct, _auto_disc: pct };
    });
  };
  const validItems = () => S.items.filter((i) => {
    if (!i.product_id) return false;
    if (i.is_piece_purchase) return i.pieces_qty > 0 && (i.unit_cost > 0 || i.carton_cost > 0);
    return i.qty > 0 && i.carton_cost > 0 && i.pack_size >= 1;
  });
  const editRows = () => S.items.filter((i) => i.product_id && (i.id || (i.is_piece_purchase ? Number(i.pieces_qty) > 0 : Number(i.qty) > 0)));
  const totals = () => validItems().reduce((acc, it) => {
    const pct = Number(it.discount_percent) || 0;
    const t = it.is_piece_purchase ? lineNetAmount(Number(it.unit_cost) || 0, Number(it.pieces_qty) || 0, pct, it.currency)
      : lineNetAmount(Number(it.carton_cost) || 0, Number(it.qty) || 0, pct, it.currency);
    if (it.currency === 'USD') acc.usd += t; else acc.iqd += t;
    return acc;
  }, { iqd: 0, usd: 0 });

  // ===== النسخ =====
  const copySupplierName = () => (store.suppliers.find((s) => s.id === Number(S.supplierId)) || {}).name || '';
  const copyDate = () => new Date().toLocaleDateString('en-GB');
  const copyItemsForOrder = () => {
    const rows = S.items.filter((it) => it.product_id && Number(it.qty) > 0 && !it.is_piece_purchase);
    if (!rows.length) { toast('لا توجد كميات للنسخ', 'err'); return; }
    const sup = copySupplierName();
    let text = '📦 قائمة بضاعة\n';
    if (sup) text += `المورد: ${sup}\n`;
    text += `التاريخ: ${copyDate()}\n━━━━━━━━━━━━━━━━━━━━\n`;
    let total = 0;
    rows.forEach((it) => { total += Number(it.qty); text += `${it.product_name}  × ${it.qty}ك\n`; });
    text += `━━━━━━━━━━━━━━━━━━━━\nالمجموع: ${total} كرتون`;
    writeClip(text, 'تم نسخ الفاتورة ✅');
  };
  const copyItemsPartial = () => {
    const rows = S.items.filter((it) => it.product_id && Number(it.qty) > 0 && !it.is_piece_purchase);
    if (!rows.length) { toast('لا توجد كميات للنسخ', 'err'); return; }
    const sup = copySupplierName();
    let text = '📦 قائمة بضاعة (جزئي)\n';
    if (sup) text += `المورد: ${sup}\n`;
    text += `التاريخ: ${copyDate()}\n━━━━━━━━━━━━━━━━━━━━\n`;
    let total = 0;
    rows.forEach((it) => {
      const real = Number(it.qty) * qtyMultiplier(it.product_name);
      total += real;
      text += `${cleanName(it.product_name)}  × ${real % 1 === 0 ? real : real.toFixed(1)}ك\n`;
    });
    text += `━━━━━━━━━━━━━━━━━━━━\nالمجموع: ${total % 1 === 0 ? total : total.toFixed(1)} كرتون`;
    writeClip(text, 'تم نسخ الفاتورة الجزئية ✅');
  };
  const copyItemsCost = () => {
    const rows = S.items.filter((it) => it.product_id && ((!it.is_piece_purchase && Number(it.qty) > 0) || (it.is_piece_purchase && Number(it.pieces_qty) > 0)));
    if (!rows.length) { toast('لا توجد عناصر للنسخ', 'err'); return; }
    const sup = copySupplierName();
    let text = '📦 قائمة الكلفة\n';
    if (sup) text += `المورد: ${sup}\n`;
    text += `التاريخ: ${copyDate()}\n━━━━━━━━━━━━━━━━━━━━\n`;
    let gI = 0;
    let gU = 0;
    rows.forEach((it, idx) => {
      const pct = Number(it.discount_percent) || 0;
      const factor = Math.max(0, 1 - pct / 100);
      const isPiece = it.is_piece_purchase;
      const lineQty = isPiece ? Number(it.pieces_qty) : Number(it.qty);
      const unitNet = (isPiece ? Number(it.unit_cost) : Number(it.carton_cost)) * factor;
      const lineTotal = unitNet * lineQty;
      if (it.currency === 'USD') gU += lineTotal; else gI += lineTotal;
      const unitDisp = it.currency === 'USD' ? `$${unitNet.toFixed(2)}` : `${Math.round(unitNet).toLocaleString('en-US')} د.ع`;
      const totDisp = it.currency === 'USD' ? `$${lineTotal.toFixed(2)}` : `${Math.round(lineTotal).toLocaleString('en-US')} د.ع`;
      text += `${idx > 0 ? '─────────────────────\n' : ''}${cleanName(it.product_name)}\n`;
      text += `   الكمية: ${isPiece ? `${it.pieces_qty} قطعة` : `${it.qty}ك`} | التعبئة: ${it.pack_size} | الكلفة: ${unitDisp}${pct > 0 ? ` (خصم ${pct}%)` : ''}\n`;
      text += `   الإجمالي: ${totDisp}\n`;
    });
    text += '━━━━━━━━━━━━━━━━━━━━\n';
    text += `💰 المجموع الكلي: ${Math.round(gI + gU * S.rate).toLocaleString('en-US')} د.ع`;
    if (gU > 0) text += `\n   (منها $${gU.toFixed(2)} بسعر صرف ${S.rate.toLocaleString('en-US')})`;
    writeClip(text, 'تم نسخ قائمة الكلفة ✅');
  };

  // ===== الرسم =====
  const lineHtml = (it) => {
    const pct = Number(it.discount_percent) || 0;
    const base = it.is_piece_purchase ? (it.pieces_qty || 0) * (it.unit_cost || 0) : (it.qty > 0 && it.carton_cost > 0 ? it.qty * it.carton_cost : 0);
    if (!base) return '-';
    const net = it.is_piece_purchase ? lineNetAmount(Number(it.unit_cost) || 0, Number(it.pieces_qty) || 0, pct, it.currency)
      : lineNetAmount(Number(it.carton_cost) || 0, Number(it.qty) || 0, pct, it.currency);
    return `<div><div>${money(it.currency === 'USD' ? Math.round(net * 10000) / 10000 : Math.round(net), it.currency)}</div>${pct > 0 ? `<div class="text-xs text-gray-400 line-through">${money(it.currency === 'USD' ? Math.round(base * 10000) / 10000 : Math.round(base), it.currency)}</div>` : ''}</div>`;
  };
  const dropdownHtml = (idx) => {
    const term = S.terms[idx] || '';
    if (!term) return '';
    const res = S.results[idx] || [];
    let inner;
    if (res.length) {
      inner = res.map((p) => `<button type="button" data-pick="${idx}:${p.id}" class="w-full px-3 py-2 text-right hover:bg-gray-50 text-sm border-b last:border-b-0">
        <div class="font-medium flex items-center gap-1.5"><span>${esc(p.name)}</span>${!p.is_active ? '<span class="text-[10px] bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded font-bold">غير مفعّل</span>' : ''}</div>
        <div class="text-xs text-gray-500">${esc(p.sku)} | ${p.supplier_id && supplierCodeOf(p.supplier_id) ? `[${esc(supplierCodeOf(p.supplier_id))}]` : ''} تعبئة: ${p.pack_size || 1} | ${p.unit_cost_currency || 'IQD'} ${Math.round((Number(p.unit_cost) || 0) * 10000) / 10000}</div></button>`).join('');
    } else if (!S.showInactive[idx]) {
      inner = `<button type="button" data-inactive="${idx}" class="w-full px-3 py-3 text-xs font-bold text-center text-amber-700 bg-amber-50 hover:bg-amber-100">🔍 ماكو نتيجة بالمنتجات المفعّلة — اضغط للبحث بغير المفعّلة</button>`;
    } else {
      inner = `<div class="px-3 py-2 text-sm text-gray-500 text-center">لا توجد نتائج لـ "${esc(term)}"<div class="text-xs mt-1">(${activeProducts().length} منتج متاح)</div></div>`;
    }
    return `<div class="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto" data-dd="${idx}">${inner}</div>`;
  };
  const fields = (it, idx) => {
    const cancelled = isEdit && !!it.id && (it.is_piece_purchase ? Number(it.pieces_qty) === 0 : Number(it.qty) === 0);
    const rec = isEdit && it.id ? it._received : undefined;
    const product = it.product_id ? `<div class="flex items-center gap-2"><div>
        <span class="text-sm ${cancelled ? 'line-through text-gray-400' : ''}">${esc(it.product_name)}</span>
        ${rec !== undefined ? `<span class="text-xs mr-1 ${rec > 0 ? 'text-green-600' : 'text-gray-400'}" title="المستلم بالمخزن">(مستلم ${rec})</span>` : ''}
        ${it.product_sku ? `<div class="text-xs text-gray-400">${esc(it.product_sku)}</div>` : ''}
        ${typeof it._neg_balance === 'number' && it._neg_balance < 0 ? `<div class="text-[10px] font-medium text-red-600">ناقص ${Math.abs(it._neg_balance)} كرتون${it._neg_sec ? `<span class="text-gray-500"> · ${it._neg_main ? 'رئيسي وثانوي' : 'ثانوي'}</span>` : ''}${it._inactive ? '<span class="text-gray-500"> · مطفأ</span>' : ''}${(it._pending_qty || 0) > 0 ? `<span class="text-amber-600"> · ${it._pending_qty} بالطريق</span>` : ''}</div>` : ''}
      </div>${!it.id ? `<button type="button" data-clear="${idx}" class="text-gray-400 hover:text-red-500">${ic('x')}</button>` : ''}</div>`
      : `<div class="relative w-full"><input type="text" data-search="${idx}" value="${esc(S.terms[idx] || '')}" class="w-full px-3 py-1.5 border rounded text-sm" placeholder="ابحث بالاسم أو الكود..." autocomplete="off">${dropdownHtml(idx)}</div>`;
    const num = 'style="font-family:system-ui,-apple-system,sans-serif"';
    return {
      cancelled,
      product,
      supplierCode: `<span class="text-xs text-blue-600 font-medium">${esc(it.supplier_code || '-')}</span>`,
      typeToggle: `<button type="button" data-toggle="${idx}" class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${it.is_piece_purchase ? 'bg-orange-100 text-orange-700 border-orange-300' : 'bg-blue-50 text-blue-600 border-blue-200'}" title="${it.is_piece_purchase ? 'شراء قطع - اضغط للتبديل لكراتين' : 'شراء كراتين - اضغط للتبديل لقطع'}">${it.is_piece_purchase ? 'قطعة' : 'كرتون'}</button>`,
      qty: it.is_piece_purchase
        ? `<input type="number" min="1" step="1" dir="ltr" data-f="pieces_qty" data-i="${idx}" class="w-full px-2 py-1.5 border border-orange-300 rounded text-sm text-center bg-orange-50" ${num} value="${it.pieces_qty || ''}" placeholder="قطع">`
        : `<input type="number" min="${isEdit && it.id ? 0 : 1}" step="1" dir="ltr" data-f="qty" data-i="${idx}" class="w-full px-2 py-1.5 border rounded text-sm text-center" ${num} value="${it.qty}">`,
      pack: `<input type="number" min="1" dir="ltr" data-f="pack_size" data-i="${idx}" class="w-full px-2 py-1.5 border rounded text-sm text-center" ${num} value="${it.pack_size}">`,
      currency: `<select data-f="currency" data-i="${idx}" class="w-full px-1 py-1.5 border rounded text-xs"><option value="IQD" ${it.currency === 'IQD' ? 'selected' : ''}>د.ع</option><option value="USD" ${it.currency === 'USD' ? 'selected' : ''}>$</option></select>`,
      unitCost: `<input type="text" inputmode="decimal" dir="ltr" data-f="unit_cost" data-i="${idx}" class="w-full px-2 py-1.5 border rounded text-sm text-center" ${num} value="${decVal(it.unit_cost)}" placeholder="0">`,
      cartonCost: `<input type="text" inputmode="decimal" dir="ltr" data-f="carton_cost" data-i="${idx}" class="w-full px-2 py-1.5 border rounded text-sm text-center bg-gray-50" ${num} value="${decVal(it.carton_cost)}" placeholder="0">`,
      discount: `<input type="text" inputmode="decimal" dir="ltr" data-f="discount_percent" data-i="${idx}" class="w-full px-2 py-1.5 border rounded text-sm text-center ${it._auto_disc > 0 && Number(it.discount_percent) === it._auto_disc ? 'bg-amber-50 border-amber-300 text-amber-800' : ''}" ${it._auto_disc > 0 && Number(it.discount_percent) === it._auto_disc ? 'title="خصم تلقائي من المورد — تگدر تغيّره"' : ''} ${num} value="${decVal(it.discount_percent)}" placeholder="0">`,
      total: `<span data-line="${idx}">${lineHtml(it)}</span>`,
      remove: `<button type="button" data-remove="${idx}" ${S.items.length === 1 || cancelled ? 'disabled' : ''} class="text-red-400 hover:text-red-600 disabled:opacity-30" title="${isEdit && it.id ? 'تصفير الكمية (إلغاء العنصر)' : 'حذف الصف'}">${ic('trash-2')}</button>`,
    };
  };
  const rowsHtml = () => {
    if (isMobile()) {
      return `<div class="space-y-3">${S.items.map((it, idx) => {
        const f = fields(it, idx);
        return `<div class="border rounded-lg p-3 space-y-2 ${f.cancelled ? 'bg-gray-100 opacity-60' : 'bg-white'}">
          <div class="flex items-start gap-2"><span class="text-xs text-gray-400 pt-1.5 shrink-0">${idx + 1}</span><div class="flex-1 min-w-0 relative">${f.product}</div><div class="pt-1 shrink-0">${f.remove}</div></div>
          <div class="flex items-center gap-2">${f.typeToggle}${it.product_id && it.supplier_code ? f.supplierCode : ''}</div>
          <div class="grid grid-cols-3 gap-2">
            <div><label class="block text-[11px] text-gray-500 mb-0.5">${it.is_piece_purchase ? 'عدد القطع' : 'الكمية'}</label>${f.qty}</div>
            <div><label class="block text-[11px] text-gray-500 mb-0.5">التعبئة</label>${f.pack}</div>
            <div><label class="block text-[11px] text-gray-500 mb-0.5">العملة</label>${f.currency}</div>
            <div><label class="block text-[11px] text-gray-500 mb-0.5">سعر الوحدة</label>${f.unitCost}</div>
            <div><label class="block text-[11px] text-gray-500 mb-0.5">سعر الكارتون</label>${f.cartonCost}</div>
            <div><label class="block text-[11px] text-gray-500 mb-0.5">خصم %</label>${f.discount}</div></div>
          <div class="flex items-center justify-between pt-2 border-t"><span class="text-xs text-gray-500">الإجمالي</span><div class="text-sm font-medium">${f.total}</div></div></div>`;
      }).join('')}</div>`;
    }
    const th = (t, w) => `<th class="px-2 py-2 text-right text-xs font-medium text-gray-700 ${w}">${t}</th>`;
    return `<div class="border rounded-lg overflow-visible"><table class="w-full"><thead class="bg-gray-50"><tr>
      ${th('#', 'w-8')}${th('المنتج', host ? 'pf-name' : 'min-w-[420px] w-[420px]')}${th('المورد', 'w-14')}<th class="px-2 py-2 text-center text-xs font-medium text-gray-700 w-14">نوع</th>
      ${th('الكمية', 'w-16')}${th('التعبئة', 'w-14')}${th('العملة', 'w-12')}${th('سعر الوحدة', 'w-24')}${th('سعر الكارتون', 'w-24')}${th('خصم %', 'w-16')}${th('الإجمالي', 'w-28')}<th class="px-2 py-2 w-8"></th></tr></thead>
      <tbody>${S.items.map((it, idx) => {
    const f = fields(it, idx);
    return `<tr class="border-t ${f.cancelled ? 'bg-gray-100 opacity-60' : ''}"><td class="px-2 py-2 text-sm text-gray-500">${idx + 1}</td><td class="px-2 py-2 relative">${f.product}</td>
          <td class="px-2 py-2 text-center">${f.supplierCode}</td><td class="px-1 py-2 text-center">${f.typeToggle}</td>
          <td class="px-2 py-2">${f.qty}</td><td class="px-2 py-2">${f.pack}</td><td class="px-2 py-2">${f.currency}</td><td class="px-2 py-2">${f.unitCost}</td>
          <td class="px-2 py-2">${f.cartonCost}</td><td class="px-2 py-2">${f.discount}</td><td class="px-2 py-2 text-sm font-medium text-center">${f.total}</td><td class="px-2 py-2">${f.remove}</td></tr>`;
  }).join('')}</tbody></table></div>`;
  };
  const totalsHtml = () => {
    const t = totals();
    return `<div class="text-center p-3 bg-green-50 border border-green-200 rounded-lg"><p class="text-xs text-green-600">إجمالي الدولار</p><p class="font-bold text-lg text-green-700">${money(Math.round(t.usd * 100) / 100, 'USD')}</p></div>
      <div class="text-center p-3 bg-gray-50 border rounded-lg"><p class="text-xs text-gray-500">إجمالي الدينار</p><p class="font-bold text-lg">${money(Math.round(t.iqd), 'IQD')}</p></div>
      <div class="text-center p-3 bg-orange-50 border border-orange-200 rounded-lg"><p class="text-xs text-orange-600">الإجمالي الكلي (د.ع)</p><p class="font-bold text-lg text-orange-700">${money(Math.round(t.iqd + t.usd * S.rate), 'IQD')}</p></div>`;
  };
  function render() {
    const sup = store.suppliers.find((s) => s.id === Number(S.supplierId));
    const pct = autoDiscPct();
    const bal = S.supplierId ? balanceOf(S.supplierId) : { balance_iqd: 0, balance_usd: 0 };
    const bi = Number(bal.balance_iqd) || 0;
    const bu = Number(bal.balance_usd) || 0;
    const supList = store.suppliers.filter((s) => { if (s.is_base) return false; if (!S.supSearch) return true; const t = S.supSearch.toLowerCase(); return s.name.toLowerCase().includes(t) || String(s.supplier_code || '').toLowerCase().includes(t); });
    const lockedType = isEdit && !!editInvoice.warehouse_id;
    const isBase = isEdit && !!editInvoice.is_base;
    if (onTitle) onTitle(sup ? sup.name : '');
    form.innerHTML = `
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="relative supplier-search-container"><label class="block text-sm font-medium text-gray-700 mb-1">التاجر *</label>
          ${sup ? `<div class="flex items-center gap-2 px-3 py-2 border border-gray-300 rounded-lg bg-gray-50"><span class="flex-1 text-sm">${esc(sup.name)}
              <span class="text-gray-500 text-xs mr-1">(${esc(sup.supplier_code)})</span>
              ${pct > 0 ? `<span class="mr-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] whitespace-nowrap" title="ينكتب تلقائياً بعمود «خصم %» لكل مادة">🏷️ خصم ${pct}%</span>` : ''}</span>
              ${isBase ? '' : `<button type="button" data-supclear class="text-gray-400 hover:text-red-500">${ic('x')}</button>`}</div>`
    : `<input type="text" data-supsearch value="${esc(S.supSearch)}" placeholder="ابحث عن المورد بالاسم أو الكود..." class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" autocomplete="off">
            ${S.supOpen ? `<div class="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
              ${supList.slice(0, 15).map((s) => `<button type="button" data-suppick="${s.id}" class="w-full px-3 py-2 text-right hover:bg-gray-50 text-sm border-b last:border-b-0"><div class="font-medium">${esc(s.name)}</div><div class="text-xs text-gray-500">${esc(s.supplier_code)}</div></button>`).join('')}
              ${supList.length === 0 ? '<div class="px-3 py-2 text-sm text-gray-500 text-center">لا توجد نتائج</div>' : ''}</div>` : ''}`}
        </div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">كود الاستلام</label>
          <input type="text" data-rc value="${esc(S.receiptCode)}" maxlength="60" class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="كود الشحنة/الوصل (اختياري)..."></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">ملاحظة</label>
          <input type="text" data-note value="${esc(S.note)}" class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" placeholder="ملاحظة اختيارية..."></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">سعر الصرف (1$ = ؟ د.ع)</label>
          <input type="number" min="1" step="0.01" dir="ltr" data-rate value="${S.rate}" class="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" style="font-family:system-ui,-apple-system,sans-serif"></div>
      </div>
      ${sup && sup.is_base ? `<div class="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800" data-basenote>${isBase ? 'أضف هنا البضاعة الموجودة في محلك وكمياتها. تدخل المخزون عند الحفظ، ولا تُسجَّل ديناً.' : '«أساسي» لبضاعتك الموجودة أصلاً، فلا يُسجَّل دين. للشراء من تاجر اختر اسمه.'}</div>` : ''}
      ${S.supplierId && (bi !== 0 || bu !== 0) ? `<div class="bg-orange-50 border border-orange-200 rounded-lg p-3">
        <div class="flex items-center gap-2 mb-2">${ic('wallet', 'w-4 h-4 text-orange-600')}<span class="text-sm font-medium text-orange-800">ذمة التاجر الحالية:</span></div>
        <div class="flex items-center gap-4 text-sm">${bi !== 0 ? `<span class="${bi > 0 ? 'text-gray-700' : 'text-red-600'}">${money(bi, 'IQD')}</span>` : ''}${bu !== 0 ? `<span class="${bu > 0 ? 'text-green-700' : 'text-red-600'}">${money(bu, 'USD')}</span>` : ''}
          <span class="text-orange-700 font-medium">= ${money(Math.round(bu * S.rate + bi), 'IQD')}</span></div>
        <p class="text-xs text-gray-500 mt-1">💡 التسديد من صفحة تفاصيل الفاتورة${isEdit ? '' : ' بعد إنشائها وتأكيدها'}</p></div>` : ''}
      <div class="border border-gray-200 rounded-lg p-3"><div class="flex gap-2">
        <label class="flex-1 flex items-center gap-2 p-2 rounded border text-sm ${lockedType ? 'opacity-40 cursor-not-allowed border-gray-200' : 'cursor-pointer'} ${S.type === 'confirmed_pending' ? 'border-yellow-400 bg-yellow-50' : 'border-gray-200 hover:bg-gray-50'}">
          <input type="radio" name="invoiceType" value="confirmed_pending" data-type ${S.type === 'confirmed_pending' ? 'checked' : ''} ${lockedType ? 'disabled' : ''} class="w-4 h-4 text-yellow-600"><span>📦 تدقيق مخزني</span>
          ${lockedType ? '<span class="text-xs text-red-500">(مدقق مسبقاً)</span>' : ''}</label>
        ${isAdmin || lockedType ? `<label class="flex-1 flex items-center gap-2 cursor-pointer p-2 rounded border text-sm ${S.type === 'confirmed_direct' ? 'border-green-400 bg-green-50' : 'border-gray-200 hover:bg-gray-50'}">
          <input type="radio" name="invoiceType" value="confirmed_direct" data-type ${S.type === 'confirmed_direct' ? 'checked' : ''} class="w-4 h-4 text-green-600"><span>✅ إدخال مباشر</span></label>` : ''}
        ${!isEdit ? `<label class="flex-1 flex items-center gap-2 cursor-pointer p-2 rounded border text-sm ${S.type === 'draft' ? 'border-gray-400 bg-gray-100' : 'border-gray-200 hover:bg-gray-50'}">
          <input type="radio" name="invoiceType" value="draft" data-type ${S.type === 'draft' ? 'checked' : ''} class="w-4 h-4 text-gray-600"><span>📝 مسودة</span></label>` : ''}
      </div>
      ${S.type === 'confirmed_direct' ? `<select data-wh ${isEdit ? 'disabled title="مخزن الفاتورة ثابت — التعديل يعكس/يدخل المخزون على نفس المخزن"' : ''} class="w-full mt-2 px-2 py-1 border border-green-300 rounded text-sm ${isEdit ? 'bg-gray-100 text-gray-600' : 'bg-white'}">
          <option value="">-- اختر المستودع --</option>${store.warehouses.map((w) => `<option value="${w.id}" ${String(w.id) === String(S.wh) ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>` : ''}</div>
      <div class="flex flex-wrap items-center gap-2"><span class="text-xs text-gray-500 ml-auto">نسخ القائمة:</span>
        <button type="button" data-copy="all" class="px-3 py-1.5 text-sm bg-green-100 text-green-700 border border-green-300 rounded-lg hover:bg-green-200 transition-colors">📋 نسخ</button>
        <button type="button" data-copy="part" class="px-3 py-1.5 text-sm bg-blue-100 text-blue-700 border border-blue-300 rounded-lg hover:bg-blue-200 transition-colors">📋 نسخ جزئي</button>
        <button type="button" data-copy="cost" class="px-3 py-1.5 text-sm bg-purple-100 text-purple-700 border border-purple-300 rounded-lg hover:bg-purple-200 transition-colors">💰 نسخ كلفة</button></div>
      <div data-rows>${rowsHtml()}</div>
      <div class="flex items-center justify-between">
        <button type="button" data-add class="text-primary-600 hover:text-primary-700 text-sm font-medium">+ إضافة صف</button>
        <button type="button" data-newprod class="text-green-600 hover:text-green-700 text-sm font-medium">+ منتج جديد</button></div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4" data-totals>${totalsHtml()}</div>
      <div class="flex flex-wrap justify-end gap-3 pt-4 border-t items-center">
        ${!S.supplierId ? '<span class="text-xs text-orange-500 mr-2">⚠️ اختر المورد</span>' : ''}
        ${btn('secondary', 'md', 'إلغاء', 'data-cancel')}
        <button type="submit" data-submit ${!S.supplierId || (!isEdit && S.type === 'confirmed_direct' && !S.wh) ? 'disabled' : ''} class="${btnCls('primary', 'md', S.type === 'confirmed_direct' ? 'bg-green-600 hover:bg-green-700' : S.type === 'confirmed_pending' ? 'bg-yellow-600 hover:bg-yellow-700' : 'bg-gray-600 hover:bg-gray-700')}">
          ${isEdit ? '💾 حفظ التعديلات' : S.type === 'confirmed_direct' ? '✅ إنشاء وإدخال المخزون' : S.type === 'confirmed_pending' ? '📦 إنشاء (للتدقيق المخزني)' : '📝 حفظ كمسودة'}</button>
      </div>`;
    bindTop();
    bindRows();
  }
  const refreshRows = () => {
    const box = form.querySelector('[data-rows]');
    box.innerHTML = rowsHtml();
    bindRows();
    refreshTotals();
  };
  const refreshTotals = () => { form.querySelector('[data-totals]').innerHTML = totalsHtml(); };
  const refreshLine = (idx) => {
    const el = form.querySelector(`[data-line="${idx}"]`);
    if (el) el.innerHTML = lineHtml(S.items[idx]);
    refreshTotals();
  };

  // ===== البنود =====
  const filterProducts = (term, list) => {
    const t = String(term || '').toLowerCase().trim();
    return list.filter((p) => String(p.name || '').toLowerCase().includes(t) || String(p.sku || '').toLowerCase().includes(t) || String(p.id).includes(t)
      || String(p.alt_code || '').toLowerCase().includes(t)).slice(0, 15);
  };
  const selectProduct = (idx, p) => {
    const pack = Math.max(1, Number(p.pack_size) || 1);
    const unit = Number(p.unit_cost) || 0;
    const carton = unit * pack;
    const sh = computeShortage(p);
    const isShort = sh.deficit > 0;
    const row = S.items[idx];
    const isPiece = row.is_piece_purchase || false;
    S.items[idx] = applyAutoDiscount({
      ...row,
      product_id: p.id,
      product_name: p.name,
      product_sku: p.sku || '',
      supplier_code: p.supplier_id ? supplierCodeOf(p.supplier_id) : '',
      pack_size: pack,
      unit_cost: unit,
      carton_cost: carton,
      currency: p.unit_cost_currency === 'USD' ? 'USD' : 'IQD',
      _base_unit: unit,
      _base_carton: carton,
      _auto_price: true,
      is_piece_purchase: isPiece,
      pieces_qty: row.pieces_qty || 0,
      qty: !isPiece && isShort ? Math.max(1, Math.ceil(sh.deficit)) : row.qty,
      _neg_balance: isShort ? -sh.deficit : undefined,
      _pending_qty: isShort ? sh.pending : undefined,
      _neg_main: isShort ? sh.mainNeg : undefined,
      _neg_sec: isShort ? sh.secNeg : undefined,
      _inactive: !p.is_active,
    }, autoDiscPct());
    if (idx === S.items.length - 1) S.items.push(blank());
    S.terms[idx] = '';
    S.results[idx] = [];
    S.showInactive[idx] = false;
    refreshRows();
  };
  const updateItem = (idx, field, raw) => {
    const it = S.items[idx];
    let value = raw;
    if (['qty', 'pieces_qty', 'pack_size', 'unit_cost', 'carton_cost', 'discount_percent'].includes(field)) value = Number(String(raw).replace(/[^\d.]/g, '')) || 0;
    if (field === 'pack_size') value = Math.max(1, value || 1);
    if (field === 'qty') value = isEdit && it.id ? Math.max(0, Math.round(value)) : Math.max(1, Math.round(value) || 1);
    if (field === 'pieces_qty') value = Math.max(1, Math.round(value) || 1);
    if (field === 'discount_percent') value = Math.min(100, Math.max(0, value));
    it[field] = value;
    if (field === 'discount_percent') it._auto_disc = undefined;
    if (['unit_cost', 'carton_cost', 'pack_size', 'currency'].includes(field)) it._auto_price = false;
    if (field === 'unit_cost' || field === 'pack_size') {
      const unit = field === 'unit_cost' ? value : Number(it.unit_cost) || 0;
      const pack = field === 'pack_size' ? value : Number(it.pack_size) || 1;
      it.carton_cost = unit * pack;
      const c = form.querySelector(`[data-f="carton_cost"][data-i="${idx}"]`);
      if (c) c.value = decVal(it.carton_cost);
    }
    if (field === 'carton_cost') {
      const pack = Math.max(1, Number(it.pack_size) || 1);
      it.unit_cost = pack > 0 ? value / pack : 0;
      const u = form.querySelector(`[data-f="unit_cost"][data-i="${idx}"]`);
      if (u) u.value = decVal(it.unit_cost);
    }
    refreshLine(idx);
  };
  // تغيير التعبئة بالفاتورة يحدّث تعبئة المنتج وسعر بيعه بنفس سعر القطعة (مثل البرنامج الحالي)
  const syncProductPack = async (idx) => {
    const it = S.items[idx];
    if (!it.product_id) return;
    const p = (store.products || []).find((x) => x.id === Number(it.product_id));
    if (!p) return;
    const oldPack = Number(p.pack_size) || 1;
    const oldSell = Number(p.sell_price_iqd) || 0;
    const newPack = Number(it.pack_size) || 1;
    if (oldPack > 0 && oldSell > 0 && oldPack !== newPack) {
      const newSell = Math.floor(oldSell / oldPack) * newPack;
      try {
        await api.put(`/api/products/${p.id}`, { pack_size: newPack, sell_price_iqd: newSell }, { quiet: true });
        p.pack_size = newPack;
        p.sell_price_iqd = newSell;
        toast(`تم تحديث سعر البيع: ${nfmt(newSell)} د.ع`, 'ok');
      } catch (_) { /* بلا صلاحية */ }
    }
  };
  const applyRemove = (idx) => {
    const row = S.items[idx];
    if (isEdit && row && row.id && editInvoice.status === 'CONFIRMED') {
      row.qty = 0;
      row.pieces_qty = 0;
      toast('تم تصفير الكمية — سيُلغى العنصر عند الحفظ', 'ok');
    } else if (S.items.length > 1) S.items.splice(idx, 1);
    refreshRows();
  };
  const removeItem = async (idx) => {
    const row = S.items[idx];
    const pid = Number(row && row.product_id) || 0;
    if (!pid) { applyRemove(idx); return; }
    const name = row.product_name || row.product_sku || `#${pid}`;
    const r = await twConfirm(`المادة: ${name}\n\nتريد إيقاف المنتج (إلغاء تفعيله) مع حذفه من الفاتورة؟`, {
      title: 'حذف المادة من الفاتورة', variant: 'danger', confirmText: 'حذف وإيقاف المنتج', extraText: 'حذف فقط', cancelText: 'إلغاء',
    });
    if (r === 'extra') { applyRemove(idx); return; }
    if (r !== true) return;
    try {
      await api.post(`/api/products/${pid}/active`, { active: false }, { quiet: true });
      const p = (store.products || []).find((x) => x.id === pid);
      if (p) p.is_active = 0;
      toast(`تم إيقاف المنتج: ${name}`, 'ok');
    } catch (e) {
      toast((e && e.message) || 'تعذّر إيقاف المنتج — حُذف من الفاتورة فقط', 'err');
    }
    applyRemove(idx);
  };

  function bindTop() {
    const q = (s) => form.querySelector(s);
    const ss = q('[data-supsearch]');
    if (ss) {
      ss.addEventListener('focus', () => { if (!S.supOpen) { S.supOpen = true; render(); const el = form.querySelector('[data-supsearch]'); el.focus(); } });
      ss.addEventListener('input', () => {
        S.supSearch = ss.value; S.supOpen = true;
        const pos = ss.selectionStart;
        render();
        const el = form.querySelector('[data-supsearch]');
        el.focus();
        try { el.setSelectionRange(pos, pos); } catch (_) { /* ignore */ }
      });
    }
    form.querySelectorAll('[data-suppick]').forEach((b) => b.addEventListener('click', () => {
      S.supplierId = Number(b.dataset.suppick); S.supSearch = ''; S.supOpen = false;
      reapplyAuto();
      render();
    }));
    q('[data-supclear]')?.addEventListener('click', () => { S.supplierId = ''; S.supSearch = ''; reapplyAuto(); render(); });
    q('[data-rc]').addEventListener('input', (e) => { S.receiptCode = e.target.value; });
    q('[data-note]').addEventListener('input', (e) => { S.note = e.target.value; });
    q('[data-rate]').addEventListener('input', (e) => { S.rate = Math.max(1, parseFloat(e.target.value) || 1500); refreshTotals(); });
    form.querySelectorAll('[data-type]').forEach((r) => r.addEventListener('change', () => {
      S.type = r.value;
      if (S.type === 'confirmed_direct' && !S.wh && store.warehouses.length) S.wh = (mainWarehouse() || store.warehouses[0]).id;
      render();
    }));
    q('[data-wh]')?.addEventListener('change', (e) => { S.wh = e.target.value ? Number(e.target.value) : ''; render(); });
    form.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => ({ all: copyItemsForOrder, part: copyItemsPartial, cost: copyItemsCost }[b.dataset.copy])()));
    q('[data-add]').addEventListener('click', () => { S.items.push(blank()); refreshRows(); });
    q('[data-newprod]').addEventListener('click', newProductModal);
    q('[data-cancel]').addEventListener('click', () => (onCancel ? onCancel() : m.close()));
  }
  function bindRows() {
    form.querySelectorAll('[data-search]').forEach((inp) => {
      const idx = Number(inp.dataset.search);
      inp.addEventListener('input', () => {
        S.terms[idx] = inp.value;
        S.showInactive[idx] = false;
        S.results[idx] = inp.value.length >= 1 ? filterProducts(inp.value, activeProducts()) : [];
        const wrap = inp.parentElement;
        const old = wrap.querySelector('[data-dd]');
        if (old) old.remove();
        wrap.insertAdjacentHTML('beforeend', dropdownHtml(idx));
        bindDropdown(wrap);
      });
      bindDropdown(inp.parentElement);
    });
    form.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => {
      const idx = Number(b.dataset.clear);
      S.items[idx] = { ...S.items[idx], product_id: '', product_name: '' };
      refreshRows();
    }));
    form.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
      const it = S.items[Number(b.dataset.toggle)];
      const was = it.is_piece_purchase;
      it.is_piece_purchase = !was;
      if (!was) { it.pieces_qty = 1; it.qty = 0; } else { it.qty = 1; it.pieces_qty = 0; }
      refreshRows();
    }));
    form.querySelectorAll('[data-f]').forEach((el) => {
      const idx = Number(el.dataset.i);
      const f = el.dataset.f;
      if (f === 'currency') { el.addEventListener('change', () => updateItem(idx, f, el.value)); return; }
      el.addEventListener('input', () => updateItem(idx, f, el.value));
      if (f === 'pack_size') el.addEventListener('change', () => syncProductPack(idx));
      if (f === 'discount_percent') el.addEventListener('change', () => refreshRows());
    });
    form.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => removeItem(Number(b.dataset.remove))));
  }
  function bindDropdown(wrap) {
    wrap.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
      const [i, pid] = b.dataset.pick.split(':').map(Number);
      const p = (store.products || []).find((x) => x.id === pid);
      if (p) selectProduct(i, p);
    }));
    wrap.querySelectorAll('[data-inactive]').forEach((b) => b.addEventListener('click', () => {
      const idx = Number(b.dataset.inactive);
      S.showInactive[idx] = true;
      S.results[idx] = filterProducts(S.terms[idx] || '', store.products || []);
      const old = wrap.querySelector('[data-dd]');
      if (old) old.remove();
      wrap.insertAdjacentHTML('beforeend', dropdownHtml(idx));
      bindDropdown(wrap);
    }));
  }

  // منتج جديد سريع — يُضاف لأول صف فارغ
  function newProductModal() {
    const pm = twModal({
      title: 'إضافة منتج جديد',
      size: 'md',
      body: `<div class="space-y-3"><div class="grid grid-cols-2 gap-3">
        <div><label class="block text-sm font-medium text-gray-700 mb-1">الرمز (SKU) *</label><input type="text" data-sku dir="ltr" class="w-full px-3 py-2 border border-gray-300 rounded-lg"></div>
        <div class="col-span-2"><label class="block text-sm font-medium text-gray-700 mb-1">اسم المنتج *</label><input type="text" data-name class="w-full px-3 py-2 border border-gray-300 rounded-lg"></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">التعبئة</label><input type="number" min="1" data-pack value="1" class="w-full px-3 py-2 border border-gray-300 rounded-lg" dir="ltr"></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">عملة الكلفة</label><select data-cur class="w-full px-3 py-2 border border-gray-300 rounded-lg"><option value="IQD">دينار</option><option value="USD">دولار</option></select></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">كلفة القطعة</label><input type="text" inputmode="decimal" data-cost class="w-full px-3 py-2 border border-gray-300 rounded-lg" dir="ltr"></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">سعر بيع الكارتون (د.ع)</label><input type="text" inputmode="numeric" data-sell class="w-full px-3 py-2 border border-gray-300 rounded-lg" dir="ltr"></div>
        <div><label class="block text-sm font-medium text-gray-700 mb-1">سعر بيع القطعة (اختياري)</label><input type="text" inputmode="numeric" data-psell class="w-full px-3 py-2 border border-gray-300 rounded-lg" dir="ltr"></div>
      </div><div class="flex justify-end gap-3 pt-3 border-t">${btn('secondary', 'md', 'إلغاء', 'data-x')}${btn('primary', 'md', 'حفظ', 'data-ok')}</div></div>`,
    });
    const q = (s) => pm.body.querySelector(s);
    q('[data-x]').addEventListener('click', () => pm.close());
    q('[data-ok]').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      busy(b, true);
      try {
        const { product } = await api.post('/api/purchases/quick-product', {
          sku: q('[data-sku]').value, name: q('[data-name]').value, pack_size: q('[data-pack]').value,
          unit_cost_currency: q('[data-cur]').value, unit_cost: Number(String(q('[data-cost]').value).replace(/[^\d.]/g, '')) || 0,
          sell_price_iqd: Number(String(q('[data-sell]').value).replace(/[^\d]/g, '')) || 0,
          unit_price_iqd: Number(String(q('[data-psell]').value).replace(/[^\d]/g, '')) || 0, supplier_id: S.supplierId || null,
        });
        store.products = [...(store.products || []), { ...product, stock_balance: 0, main_stock_balance: 0, pending_audit_qty: 0 }];
        const empty = S.items.findIndex((it) => !it.product_id);
        if (empty !== -1) selectProduct(empty, store.products[store.products.length - 1]);
        toast('تم إضافة المنتج بنجاح', 'ok');
        pm.close();
      } catch (_) { busy(b, false); }
    });
  }

  // كشف استلام للفاتورة المنشأة حديثاً (نفس كشف استلام البضائع)
  function printNew(invoiceNumber, rows) {
    let totalRemaining = 0;
    const whName = S.type === 'confirmed_direct' ? ((store.warehouses.find((w) => Number(w.id) === Number(S.wh)) || {}).name || '') : '';
    const rowsHtml2 = rows.map((it) => {
      const isPiece = !!it.is_piece_purchase;
      const remaining = Math.abs(Number(isPiece ? it.pieces_qty : it.qty)) || 0;
      totalRemaining += remaining;
      const pack = it.pack_size ? ` <span class="pack">(${esc(it.pack_size)})</span>` : '';
      return `<tr${remaining <= 0 ? ' class="done"' : ''}><td><b>${esc(it.product_sku)}</b> ${esc(cleanName(it.product_name))}${pack}</td>
        <td class="qty rem">${remaining > 0 ? `${remaining}${isPiece ? ' <span class="u">قطع</span>' : ''}` : '✔'}</td><td style="text-align:center;padding:6px 4px"><span class="chk"></span></td></tr>`;
    }).join('');
    printHtml(`<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="UTF-8"><title>كشف استلام - فاتورة #${esc(invoiceNumber)}</title><style>
      *{margin:0;padding:0;box-sizing:border-box}body{font-family:'Segoe UI',Tahoma,sans-serif;padding:15px;direction:rtl;font-size:14px}
      .header{text-align:center;margin-bottom:14px;background:#2563eb;color:white;padding:12px;border-radius:8px}.header h1{font-size:20px;margin-bottom:4px}.header p{font-size:12px;opacity:.95}
      table{width:100%;border-collapse:collapse;margin-bottom:14px}th{background:#1d4ed8;color:white;padding:10px 8px;text-align:right;font-size:14px}td{padding:10px 8px;border:1px solid #d1d5db;font-size:13px}
      tr:nth-child(even){background:#eff6ff}tr.done td{color:#6b7280}.qty{text-align:center;font-weight:bold;font-size:16px}.rem{color:#dc2626}.pack{color:#6b7280;font-weight:bold}.u{font-size:12px;font-weight:bold;color:#c2410c}
      .chk{display:block;width:100%;min-width:110px;height:38px;border:2px solid #9ca3af;border-radius:5px}.total{background:#dbeafe;padding:12px;border-radius:8px;text-align:center;font-size:17px;font-weight:bold;color:#1d4ed8}
      .sign{margin-top:22px;display:flex;justify-content:space-between;font-size:13px}.sign div{width:45%;border-top:1px solid #9ca3af;padding-top:6px;text-align:center}@media print{body{padding:5px}}</style></head><body>
      <div class="header"><h1>كشف استلام البضائع — فاتورة #${esc(invoiceNumber)}</h1><p>المورّد: ${esc(copySupplierName())}${whName ? ` | المخزن: ${esc(whName)}` : ''} | الحالة: لم تستلم | تاريخ الشراء: ${copyDate()} | الطباعة: ${copyDate()}</p></div>
      <table><thead><tr><th style="width:52%">المنتج</th><th style="width:14%;text-align:center">متبقي</th><th style="width:34%;text-align:center">تم / المستلم</th></tr></thead><tbody>${rowsHtml2}</tbody></table>
      <div class="total">عدد الأصناف: ${rows.length} | إجمالي المتبقي: ${totalRemaining}</div><div class="sign"><div>توقيع المستلم</div><div>توقيع المسؤول</div></div></body></html>`);
  }
  function printPrompt(invoiceNumber, id, rows) {
    const pm = twModal({
      title: 'تم إنشاء الفاتورة',
      size: 'sm',
      body: `<div class="space-y-5 text-center"><p class="text-gray-700">فاتورة <span class="font-bold" dir="ltr">#${esc(invoiceNumber)}</span> — تريد طباعتها؟</p>
        <div class="flex justify-center gap-3">${btn('primary', 'md', `${ic('printer', 'w-4 h-4 ml-1')} نعم، طباعة`, 'data-yes', 'bg-orange-600 hover:bg-orange-700')}${btn('secondary', 'md', 'لا', 'data-no')}</div></div>`,
    });
    pm.body.querySelector('[data-yes]').addEventListener('click', () => {
      printNew(invoiceNumber, rows);
      if (id) api.post(`/api/purchases/${id}/printed`, {}, { quiet: true }).then(() => { if (onPrinted) onPrinted(id); }).catch(() => {});
      pm.close();
    });
    pm.body.querySelector('[data-no]').addEventListener('click', () => pm.close());
  }

  const toApiItem = (i) => ({
    id: i.id,
    product_id: Number(i.product_id),
    is_pieces: i.is_piece_purchase ? 1 : 0,
    qty: i.is_piece_purchase ? Math.abs(Number(i.pieces_qty)) : Math.abs(Number(i.qty)),
    pack_size: Number(i.pack_size) || 1,
    currency: i.currency,
    unit_cost: Math.abs(Number(i.unit_cost)) || 0,
    carton_cost: i.is_piece_purchase ? undefined : Math.abs(Number(i.carton_cost)) || 0,
    discount_pct: Number(i.discount_percent) || 0,
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.saving) return;
    if (!S.supplierId) { toast('يرجى اختيار المورد', 'err'); return; }
    const sb = form.querySelector('[data-submit]');
    if (isEdit) {
      const rows = editRows();
      if (!rows.length) { toast('لا يمكن حفظ فاتورة بدون عناصر', 'err'); return; }
      S.saving = true;
      busy(sb, true);
      try {
        const res = await api.put(`/api/purchases/${editInvoice.id}`, {
          supplier_id: Number(S.supplierId), receipt_code: S.receiptCode.trim(), notes: S.note, usd_rate: S.rate, items: rows.map(toApiItem),
        });
        toast('تم حفظ التعديلات', 'ok');
        m.close();
        if (onSaved) onSaved(res.invoice);
      } catch (_) { busy(sb, false); }
      S.saving = false;
      return;
    }
    if (S.type === 'confirmed_direct' && !S.wh) { toast('يرجى اختيار المستودع للإدخال المباشر', 'err'); return; }
    const valid = validItems();
    if (valid.some((i) => Number(i.carton_cost) < 0 || Number(i.unit_cost) < 0 || Number(i.qty) < 0)) { toast('لا يمكن إدخال قيم سالبة في الأسعار أو الكميات', 'err'); return; }
    S.saving = true;
    if (S.type === 'confirmed_direct') {
      const wh = store.warehouses.find((w) => Number(w.id) === Number(S.wh));
      const ok = await twConfirm(`ستدخل مواد الفاتورة (${valid.length}) إلى «${wh ? wh.name : 'المخزن'}» مباشرة، بلا تدقيق مخزني.`, { title: 'إدخال مباشر للمخزن', confirmText: 'تأكيد الإدخال', cancelText: 'رجوع' });
      if (!ok) { S.saving = false; return; }
    }
    busy(sb, true);
    try {
      const created = await api.post('/api/purchases', {
        supplier_id: Number(S.supplierId), notes: S.note || undefined, receipt_code: S.receiptCode.trim() || undefined, invoice_type: S.type,
        warehouse_id: S.type === 'confirmed_direct' && S.wh ? Number(S.wh) : undefined, usd_rate: S.rate, items: valid.map(toApiItem),
      });
      toast({
        confirmed_pending: 'تم إنشاء الفاتورة - ستظهر في صفحة استلام البضائع للتدقيق',
        confirmed_direct: 'تم إنشاء الفاتورة وإدخال المنتجات للمخزون',
        draft: 'تم حفظ الفاتورة كمسودة',
      }[S.type], 'ok');
      m.close();
      if (onSaved) onSaved();
      if (valid.length) printPrompt(String(created.invoice_number || ''), created.id, valid);
    } catch (_) { busy(sb, false); }
    S.saving = false;
  });

  render();
  let cards = isMobile();
  const relayout = () => { if (cards !== isMobile()) { cards = !cards; refreshRows(); } }; // تغيّر العرض والتبويب مخفي
  return { ...m, snapshot, relayout };
}
