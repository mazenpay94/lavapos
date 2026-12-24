// © 2026 Lava Tools — MIT License (see LICENSE)
// نموذج المنتج — مثل ProductForm بالبرنامج الحالي:
// العملة، الاسم مع اقتراح المنتجات الموجودة، الكود بالتوليد، المجهز بالبحث، سعر الوحدة والتعبئة والمصاريف وسعر الكارتون وسعر القطعة المستقل،
// وملخص الحساب (كلفة FIFO الفعلية، الصافية، التقديرية، الكلية، كلفة القطعة، المفرد، الكارتون، الربح) مع «نسخ النص» و«نسخ وإضافة»
import { api, qs } from '../api.js';
import { toast } from '../ui.js';
import { twModal, btnCls, busy } from '../tw.js';
import {
  esc, ic, copyText, productText,
} from './shared.js';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
function parseSku(sku) {
  const m = /^([A-Z])(\d+)$/.exec(sku || '');
  return m ? { letter: m[1], number: parseInt(m[2], 10) } : null;
}
function getNextLetter(l) {
  const i = LETTERS.indexOf(l);
  return i === -1 ? 'A' : LETTERS[(i + 1) % LETTERS.length];
}

const INP = 'w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:border-transparent placeholder:text-gray-400 transition-all duration-200 border-gray-300 focus:ring-primary-500';
const LBL = 'block text-sm font-medium text-gray-700 mb-1';
const NOSPIN = '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';
const loc = (n) => (Number(n) || 0).toLocaleString('en-US');
const fmtUnitCost = (v) => String(+Number(v).toFixed(9));
const input = (label, attrs, extra = '') => `<div class="w-full" data-fld>${label ? `<label class="${LBL}" data-lbl>${label}</label>` : ''}<div class="relative"><input class="${INP} ${extra}" ${attrs}></div></div>`;

export function openProductForm({
  product = null, suppliers = [], usdRate = 1500, onSaved, onNavigate,
}) {
  const p = product || {};
  const defSup = suppliers.find((s) => s.code === 'MK') || suppliers[0] || null;
  const F = {
    name: p.name || '',
    sku: p.sku || '',
    skuIsAuto: !product,
    supplierId: p.supplier_id || (defSup ? defSup.id : ''),
    isActive: product ? !!p.is_active : true,
    autoDisable: !!p.auto_disable_at_zero,
    currency: p.unit_cost_currency === 'USD' ? 'USD' : 'IQD',
    packSize: Number(p.pack_size) || 1,
    packSizeStr: String(Number(p.pack_size) || 1),
    unitCost: Number(p.unit_cost) || 0,
    unitCostStr: Number(p.unit_cost) ? fmtUnitCost(p.unit_cost) : '',
    marketRate: Number(usdRate) || 1500,
    expenses: Number(p.expenses_iqd) || 0,
    actual: Number(p.actual_expenses_iqd) || 0,
    sell: Number(p.sell_price_iqd) || 0,
    piece: Number(p.unit_price_iqd) || 0,
    sellUsd: Number(p.sell_price_usd) || '', // اختياري: الفارغ يُحسب من سعر الدينار ÷ سعر الصرف وقت البيع
    pieceUsd: Number(p.unit_price_usd) || '',
    pieceAuto: true, // سعر القطعة يتبع الكارتون حتى يُكتب بيده
    fifoCost: null,
    fifoUsd: null,
    fifoQty: 0,
    fifoLanded: null,
    origRawUnit: Number(p.unit_cost) || 0,
    saving: false,
    suggestions: [],
    hi: -1,
    summaryOpen: false,
  };
  const autoPiece = () => (F.packSize > 0 ? Math.round((Number(F.sell) || 0) / F.packSize) : 0);
  F.pieceAuto = !F.piece || F.packSize <= 1 || F.piece === autoPiece();
  const usdOf = (v) => (v < 1 ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100);
  const iqdOf = (v) => Math.round(v * (Number(F.marketRate) || 1500));
  // الأصل متزامن: تغيير أحد السعرين يحسب الآخر بسعر الصرف، ويُحفظ سعر الدولار فارغاً ليتبع الدينار وسعر الصرف دائماً.
  // «سعر دولار منفصل»: كل عملة بسعرها ولا يؤثر أحدهما على الآخر (سعر دولار محفوظ يختلف عن المحسوب = منفصل).
  const rateNow = () => Number(F.marketRate) || 1500;
  const autoUsd = () => usdOf((Number(F.sell) || 0) / rateNow());
  const autoPieceUsd = () => usdOf((F.pieceAuto ? autoPiece() : F.piece) / rateNow());
  F.usdSplit = !!((F.sellUsd && F.sellUsd !== autoUsd()) || (F.pieceUsd && F.packSize > 1 && F.pieceUsd !== autoPieceUsd()));
  const setSell = (v) => { if (v !== F.sell) { F.sell = v; if (!F.usdSplit) F.sellUsd = ''; } };

  // كلف إضافية = النقل (يُملأ من مصاريف الشراء) + ما يُضاف باليد. تعديل المجموع يُبقي حصة النقل ويغيّر الباقي
  const extra = () => (Number(F.expenses) || 0) + (Number(F.actual) || 0);
  const setExtra = (v, e) => { F.expenses = e; if (v >= e) F.actual = v - e; else { F.expenses = v; F.actual = 0; } };

  // ===== الحساب =====
  const D = () => {
    const qty = Number(F.packSize) || 0;
    const cost = Number(F.unitCost) || 0;
    const rate = Number(F.marketRate) || 1500;
    const base = F.currency === 'USD' ? Math.round(qty * cost * rate) : Math.round(qty * cost * 10000) / 10000;
    const netCur = +(qty * cost).toFixed(6);
    const total = base + (Number(F.expenses) || 0) + (Number(F.actual) || 0);
    const profit = (Number(F.sell) || 0) - total;
    const unitPrice = F.pieceAuto || qty <= 1 ? autoPiece() : F.piece;
    const pieceCost = qty > 0 ? total / qty : 0;
    // كشف ازدواج النقل: الصافية تساوي (الخام + النقل) أصلاً فإضافة «كلف إضافية» فوقها تحتسب النقل مرتين
    let warn = null;
    const rawUnit = F.origRawUnit;
    const expEst = Number(F.expenses) || 0;
    if (product && F.currency === 'IQD' && rawUnit > 0 && qty > 0 && expEst > 0) {
      const rawNet = Math.round(rawUnit * qty);
      const landedNet = rawNet + expEst;
      const tol = Math.max(50, expEst * 0.05);
      if (Math.abs(base - landedNet) <= tol && base > rawNet + tol) warn = { rawNet, expEst, curNet: base };
    }
    return {
      base, netCur, total, profit, unitPrice, pieceCost, pieceProfit: unitPrice - pieceCost, carton: Number(F.sell) || 0, warn,
    };
  };

  const curBtn = (c) => {
    const on = F.currency === c;
    const onCls = c === 'IQD' ? 'bg-blue-600 text-white' : 'bg-green-600 text-white';
    return `px-3 py-1 rounded-md text-xs font-bold transition-all ${on ? onCls : 'text-gray-600 hover:bg-gray-200'}`;
  };
  const supLabel = () => {
    const s = suppliers.find((x) => String(x.id) === String(F.supplierId));
    return s ? `[${s.code}] ${s.name}` : '';
  };
  const root = document.createElement('div');
  root.innerHTML = `<div class="flex flex-col md:flex-row gap-6" style="direction:rtl">
    <div class="flex-1 space-y-3">
      <div class="border border-gray-200 rounded-xl p-3 space-y-3">
        <div class="relative">
          <div class="relative">
            ${input('اسم المنتج *', `type="text" data-name value="${esc(F.name)}" placeholder="أدخل اسم المنتج" autocomplete="off"`)}
            <button type="button" data-sugx class="absolute left-2 top-9 p-1 text-gray-400 hover:text-red-500 hover:bg-gray-100 rounded transition-colors hidden" title="إغلاق البحث (Esc)">${ic('x', 'w-4 h-4')}</button>
          </div>
          <div data-sug class="absolute z-50 w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg max-h-48 overflow-y-auto hidden"></div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="relative">
            ${input('كود المنتج *', `type="text" data-sku value="${esc(F.sku)}" placeholder="A1000" style="direction:ltr;text-align:right"`)}
            ${!product ? `<button type="button" data-skuref class="absolute left-2 top-9 p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded transition-colors" title="توليد كود جديد">${ic('refresh-cw', 'w-4 h-4')}</button>` : ''}
          </div>
          <div class="relative">
            <label class="block text-sm font-medium text-gray-700 mb-1">المورد</label>
            <div class="relative">
              <input type="text" data-supinp value="${esc(supLabel())}" placeholder="ابحث عن المورد..." autocomplete="off"
                class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500">
              <span class="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">▼</span>
            </div>
            <div data-suplist class="absolute z-50 w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg max-h-48 overflow-y-auto hidden"></div>
          </div>
        </div>
      </div>
      <div class="border border-gray-200 rounded-xl p-3 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-gray-800">الكلفة</h3>
          <div class="flex items-center gap-2">
            <span data-usd class="text-xs text-green-700 ${F.currency === 'USD' ? '' : 'hidden'}">1$ = ${loc(F.marketRate)} د.ع</span>
            <div class="flex gap-1 bg-gray-100 rounded-lg p-1">
              <button type="button" data-cur="IQD" class="${curBtn('IQD')}">دينار</button>
              <button type="button" data-cur="USD" class="${curBtn('USD')}">دولار</button>
            </div>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          ${input(`سعر الوحدة (${F.currency === 'USD' ? '$' : 'د.ع'})`, `type="text" inputmode="decimal" data-ucost value="${esc(F.unitCostStr)}" placeholder="0"`)}
          ${input('التعبئة (قطع)', `type="text" inputmode="numeric" data-pack value="${esc(F.packSizeStr)}" placeholder="1"`)}
          ${input('كلف إضافية (د.ع)', `type="number" step="any" data-exp value="${extra() || ''}" placeholder="0" title="كل ما يُضاف إلى كلفة الكارتون: نقل، حوالة، تغليف. يُملأ النقل تلقائياً من مصاريف فواتير الشراء، ويمكن تعديل المجموع."`)}
        </div>
      </div>
      <div class="border border-gray-200 rounded-xl p-3 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-gray-800">سعر البيع</h3>
          <label class="flex items-center gap-2 cursor-pointer text-sm text-gray-700"><input type="checkbox" data-usdsplit ${F.usdSplit ? 'checked' : ''} class="w-4 h-4 rounded border-gray-300 text-blue-600"><span>سعر دولار منفصل</span></label>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          ${input('الكارتون (د.ع)', `type="number" step="any" data-sell value="${F.sell || ''}" placeholder="0"`)}
          ${input('الكارتون ($)', `type="number" step="any" min="0" data-sellusd value="${F.sellUsd}"`)}
          ${input('القطعة (د.ع)', 'type="number" step="any" data-piece value="" placeholder="0"')}
          ${input('القطعة ($)', `type="number" step="any" min="0" data-pieceusd value="${F.pieceUsd}"`)}
        </div>
        <div class="text-[10px] text-gray-400"><span data-usdhint></span> <span data-piecehint></span></div>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex gap-2">
          <button type="button" data-save class="${btnCls('primary', 'md')}">${ic('save', 'w-4 h-4')}${product ? 'حفظ التعديلات' : 'إضافة'}</button>
          <button type="button" data-cancel class="${btnCls('secondary', 'md')}">إلغاء</button>
        </div>
        ${product ? `<label class="flex items-center gap-2 cursor-pointer text-sm font-medium text-gray-700"><input type="checkbox" id="pf-active" data-active ${F.isActive ? 'checked' : ''} class="w-5 h-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500">متاح للبيع</label>` : ''}
      </div>
    </div>

    <div class="w-full md:w-64 shrink-0 md:sticky md:top-4" dir="rtl">
      <button type="button" data-sumtoggle class="md:hidden w-full flex items-center justify-between bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5">
        <span class="text-sm font-bold text-gray-800">ملخص الحساب</span>
        <span class="flex items-center gap-3 text-xs">
          <span class="text-yellow-700 font-bold" data-s="mcost"></span>
          <span class="font-bold" data-s="mprofit"></span>
          <span data-s="mchev">${ic('chevron-down', 'w-4 h-4 text-gray-400')}</span>
        </span>
      </button>
      <div data-sumbox class="bg-gray-50 border border-gray-200 rounded-xl p-3 space-y-2 hidden md:block">
        <div class="text-sm font-bold text-gray-800 text-center border-b pb-2">ملخص الحساب
          <div class="text-[9px] font-normal text-gray-400 mt-0.5">القيم تقريبية — كلفة FIFO الفعلية تُحسب من الدفعات</div>
        </div>
        <div data-fifo class="bg-purple-50 rounded-lg p-2 border-2 border-purple-400 text-center hidden">
          <div class="text-purple-700 text-[10px] font-bold mb-1">كلفة FIFO الفعلية (متوسط مرجّح)</div>
          <div class="text-base font-bold text-purple-900"><span data-s="fifocost"></span> <span class="text-[10px]">د.ع</span><span class="text-xs text-green-700 mr-2" data-s="fifousd"></span></div>
          <div class="text-[9px] text-purple-500" data-s="fifoqty"></div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="bg-white rounded-lg p-2 border-2 border-gray-400 shadow-sm text-center">
            <div class="text-gray-500 text-[10px] mb-1">الكلفة الصافية</div>
            <input type="number" step="any" data-net placeholder="0" class="w-full bg-white border border-gray-300 rounded px-1 py-0.5 text-base font-bold text-center focus:outline-none focus:ring-1 focus:ring-gray-400 ${NOSPIN}">
            <div class="text-[10px] text-gray-400" data-s="netcur"></div>
          </div>
          <div data-estcard class="rounded-lg p-2 border shadow-sm text-center bg-white">
            <div class="text-gray-500 text-[10px] mb-1">كلف إضافية <span class="text-purple-600 font-bold hidden" data-s="estfifo">FIFO</span></div>
            <div class="text-base font-bold text-gray-800" data-s="est"></div>
            <div class="text-[10px] text-gray-400" data-s="estcur">د.ع</div>
          </div>
        </div>
        <div data-warn class="bg-amber-50 border border-amber-400 rounded-lg p-2 space-y-1.5 hidden">
          <div class="text-[11px] font-bold text-amber-800">⚠️ الكلفة الصافية تبدو شاملة النقل</div>
          <div class="text-[10px] text-amber-700 leading-relaxed" data-s="warntext"></div>
          <button type="button" data-warnfix class="w-full bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold py-1 px-2 rounded transition-colors"></button>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="col-span-2 bg-yellow-50 rounded-lg p-2 border-2 border-yellow-400 text-center">
            <div class="text-yellow-700 text-[10px] font-bold mb-1">الكلفة الكلية</div>
            <input type="number" step="any" data-total placeholder="0" class="w-full bg-white border border-yellow-300 rounded px-1 py-0.5 text-base font-bold text-center focus:outline-none focus:ring-1 focus:ring-yellow-400 ${NOSPIN}">
            <div class="text-[10px] text-yellow-600">د.ع</div>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="bg-orange-50 rounded-lg p-2 border border-orange-300 text-center">
            <div class="text-orange-700 text-[10px] font-bold mb-1">كلفة القطعة</div>
            <div class="text-base font-bold text-orange-800" data-s="piececost"></div>
            <div class="text-[10px] text-orange-500">د.ع</div>
          </div>
          <div class="bg-blue-50 rounded-lg p-2 border-2 border-blue-400 text-center">
            <div class="text-blue-700 text-[10px] font-bold mb-1">سعر القطعة</div>
            <input type="number" step="any" data-unit placeholder="0" class="w-full bg-white border border-blue-300 rounded px-1 py-0.5 text-base font-bold text-center focus:outline-none focus:ring-1 focus:ring-blue-400 ${NOSPIN}">
            <div class="text-[10px] text-blue-600" data-s="pieceprofit"></div>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="bg-green-50 rounded-lg p-2 border-2 border-green-400 text-center">
            <div class="text-green-700 text-[10px] font-bold mb-1" data-s="cartonlbl"></div>
            <input type="number" step="any" data-carton placeholder="0" class="w-full bg-white border border-green-300 rounded px-1 py-0.5 text-base font-bold text-center focus:outline-none focus:ring-1 focus:ring-green-400 ${NOSPIN}">
            <div class="text-[10px] text-green-600">د.ع</div>
          </div>
          <div data-profitcard class="rounded-lg p-2 text-center">
            <div class="text-[10px] font-bold mb-1" data-s="profitlbl"></div>
            <div class="text-base font-bold" data-s="profit"></div>
            <div class="text-[10px]" data-s="profitcur">د.ع</div>
          </div>
        </div>
        <button type="button" data-copy class="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-3 rounded-lg shadow transition-colors duration-200 flex items-center justify-center gap-2 text-sm">${ic('copy', 'w-4 h-4')}نسخ النص</button>
        <button type="button" data-copyadd class="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-3 rounded-lg shadow transition-colors duration-200 flex items-center justify-center gap-2 text-sm mt-2 disabled:opacity-50">${ic('save', 'w-4 h-4')}نسخ وإضافة</button>
      </div>
    </div>
  </div>`;

  const $ = (sel) => root.querySelector(sel);
  const S = (k) => root.querySelector(`[data-s="${k}"]`);
  const focused = (el) => el && document.activeElement === el;
  const setVal = (el, v) => { if (el && !focused(el)) el.value = v; };

  // ===== تحديث العرض (بلا إعادة بناء الحقول حتى لا يضيع المؤشر) =====
  function update() {
    const d = D();
    setVal($('[data-ucost]'), F.unitCostStr);
    setVal($('[data-sell]'), F.sell || '');
    setVal($('[data-exp]'), extra() || '');
    // FIFO
    const fifoOn = F.fifoCost !== null && F.fifoQty > 0;
    $('[data-fifo]').classList.toggle('hidden', !fifoOn);
    if (fifoOn) {
      S('fifocost').textContent = loc(F.fifoCost);
      S('fifousd').textContent = F.fifoUsd !== null ? `/ $${F.fifoUsd}` : '';
      S('fifoqty').textContent = `على ${+F.fifoQty.toFixed(2)} كرتون متبقٍ`;
    }
    setVal($('[data-net]'), F.currency === 'USD' ? (d.netCur || '') : (d.base || ''));
    S('netcur').textContent = F.currency === 'USD' ? '$' : 'د.ع';
    // التقديرية: من FIFO إن وُجدت حصة نقل فعلية، وإلا المُدخلة
    const fifoExp = F.fifoLanded !== null && F.fifoLanded > 0 ? F.fifoLanded : 0;
    const fromFifo = fifoExp > 0;
    $('[data-estcard]').className = `rounded-lg p-2 border shadow-sm text-center ${fromFifo ? 'bg-purple-50 border-purple-300' : 'bg-white'}`;
    S('estfifo').classList.toggle('hidden', !fromFifo);
    S('est').className = `text-base font-bold ${fromFifo ? 'text-purple-900' : 'text-gray-800'}`;
    S('est').textContent = loc(extra());
    S('estcur').textContent = `د.ع ${fromFifo ? '(حقيقي)' : ''}`;
    // تنبيه ازدواج النقل
    $('[data-warn]').classList.toggle('hidden', !d.warn);
    if (d.warn) {
      S('warntext').innerHTML = `القيمة <span class="font-bold">${loc(d.warn.curNet)}</span> ≈ الخام <span class="font-bold">${loc(d.warn.rawNet)}</span> + النقل <span class="font-bold">${loc(d.warn.expEst)}</span>. وبما أن «كلف إضافية» تُضاف فوقها، سيُحتسب النقل <span class="font-bold">مرتين</span>. الصافية يجب أن تكون بدون نقل.`;
      $('[data-warnfix]').textContent = `تصحيح → اجعل الصافية ${loc(d.warn.rawNet)} (بدون نقل)`;
      $('[data-warnfix]').dataset.raw = d.warn.rawNet;
    }
    setVal($('[data-total]'), (Math.round(d.total * 10000) / 10000) || '');
    S('piececost').textContent = loc(Math.round(d.pieceCost));
    S('pieceprofit').textContent = `ربح القطعة ${loc(Math.round(d.pieceProfit))}`;
    S('pieceprofit').className = `text-[10px] font-bold ${d.pieceProfit >= 0 ? 'text-green-600' : 'text-red-600'}`;
    const single = F.packSize <= 1;
    setVal($('[data-piece]'), d.unitPrice || '');
    $('[data-piece]').disabled = single;
    $('[data-unit]').disabled = single;
    $('[data-piecehint]').textContent = single ? 'التعبئة 1: القطعة بسعر الكارتون نفسه.'
      : F.pieceAuto ? 'محسوب من سعر الكارتون ÷ التعبئة — اكتب سعراً آخر ليصير مستقلاً.' : 'سعر مستقل عن الكارتون — امسحه ليُحسب من سعر الكارتون.';
    // الدولار: الفارغ يعرض السعر الذي سيُحسب
    const usd = (v) => String(v < 1 ? Math.round(v * 1000) / 1000 : Math.round(v * 100) / 100);
    const rate = Number(F.marketRate) || 1500;
    const cartonUsd = (F.usdSplit && Number(F.sellUsd)) || d.carton / rate;
    const pcUsd = F.usdSplit && (single || Number(F.sellUsd)) ? cartonUsd / (F.packSize || 1) : d.unitPrice / rate;
    $('[data-usdhint]').textContent = F.usdSplit ? 'كل عملة بسعرها، ولا يتغيّر أحدهما مع الآخر.' : 'السعران متزامنان بسعر الصرف.';
    $('[data-sellusd]').placeholder = d.carton ? `محسوب: ${usd(d.carton / rate)}` : '0';
    $('[data-pieceusd]').placeholder = pcUsd ? `محسوب: ${usd(pcUsd)}` : '0';
    $('[data-pieceusd]').disabled = single;
    if (single) F.pieceUsd = '';
    setVal($('[data-sellusd]'), F.usdSplit ? F.sellUsd : (usdOf(d.carton / rate) || ''));
    setVal($('[data-pieceusd]'), F.usdSplit ? F.pieceUsd : (usdOf(d.unitPrice / rate) || ''));
    setVal($('[data-unit]'), Math.round(d.unitPrice) || '');
    S('cartonlbl').textContent = `الكارتون (${F.packSize})`;
    setVal($('[data-carton]'), Math.round(d.carton) || '');
    const ok = d.profit >= 0;
    $('[data-profitcard]').className = `rounded-lg p-2 text-center ${ok ? 'bg-green-50 border-2 border-green-400' : 'bg-red-50 border-2 border-red-400'}`;
    S('profitlbl').className = `text-[10px] font-bold mb-1 ${ok ? 'text-green-600' : 'text-red-600'}`;
    S('profitlbl').textContent = `ربح الكارتون ${ok ? '✅' : '⚠️'}`;
    S('profit').className = `text-base font-bold ${ok ? 'text-green-700' : 'text-red-700'}`;
    S('profit').textContent = loc(d.profit);
    S('profitcur').className = `text-[10px] ${ok ? 'text-green-500' : 'text-red-500'}`;
    // شريط الموبايل المطوي
    S('mcost').textContent = `كلفة ${loc(Math.round(d.total) || 0)}`;
    S('mprofit').className = `font-bold ${ok ? 'text-green-700' : 'text-red-700'}`;
    S('mprofit').textContent = `ربح ${loc(d.profit)}`;
  }

  // ===== الحقول =====
  root.querySelectorAll('[data-cur]').forEach((b) => b.addEventListener('click', () => {
    F.currency = b.dataset.cur;
    root.querySelectorAll('[data-cur]').forEach((x) => { x.className = curBtn(x.dataset.cur); });
    $('[data-usd]').classList.toggle('hidden', F.currency !== 'USD');
    $('[data-ucost]').closest('[data-fld]').querySelector('[data-lbl]').textContent = `سعر الوحدة (${F.currency === 'USD' ? '$' : 'د.ع'})`;
    update();
  }));

  // الاسم: اقتراح منتج موجود (للإضافة فقط) — Enter يثبّت الاسم، الأسهم تختار منتجاً موجوداً، Esc يغلق
  const nameEl = $('[data-name]');
  const sugEl = $('[data-sug]');
  const sugX = $('[data-sugx]');
  let sugTimer = null;
  const showSug = (on) => { sugEl.classList.toggle('hidden', !on); sugX.classList.toggle('hidden', !on); };
  const drawSug = () => {
    sugEl.innerHTML = `<div class="px-3 py-1.5 text-[10px] text-gray-400 border-b bg-gray-50 flex justify-between"><span>Enter تأكيد الاسم · ↑↓ اختيار منتج موجود</span><span>Esc إغلاق</span></div>
      ${F.suggestions.map((s, i) => `<div data-si="${i}" class="px-3 py-2 cursor-pointer flex items-center justify-between ${i === F.hi ? 'bg-blue-100' : 'hover:bg-blue-50'}">
        <span class="font-medium">${esc(s.name)}</span>
        <div class="flex items-center gap-2">
          <span class="text-[10px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded font-medium" title="رصيد الكراتين (كل المخازن)">كرتون ${loc(s.stock_cartons)}</span>
          <span class="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-medium" title="رصيد القطع (كل المخازن)">قطعة ${loc(s.stock_loose)}</span>
          <span class="text-xs text-gray-500 font-mono">${esc(s.sku)}</span>
          ${!s.is_active ? '<span class="text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded">متوقف</span>' : ''}
        </div></div>`).join('')}`;
  };
  const pick = (i) => {
    const s = F.suggestions[i];
    if (!s) return;
    showSug(false);
    F.hi = -1;
    if (onNavigate) onNavigate(s, modal);
  };
  nameEl.addEventListener('input', () => {
    F.name = nameEl.value;
    F.hi = -1;
    clearTimeout(sugTimer);
    if (!product && onNavigate && F.name.trim().length >= 2) {
      sugTimer = setTimeout(async () => {
        try {
          const r = await api.get(`/api/products/search${qs({ q: F.name.trim() })}`, { quiet: true });
          F.suggestions = (r.rows || []).slice(0, 10);
          drawSug();
          showSug(F.suggestions.length > 0 && document.activeElement === nameEl);
        } catch (_) { F.suggestions = []; showSug(false); }
      }, 300);
    } else { F.suggestions = []; showSug(false); }
  });
  nameEl.addEventListener('keydown', (e) => {
    if (sugEl.classList.contains('hidden') || !F.suggestions.length) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); showSug(false); F.hi = -1; } else if (e.key === 'ArrowDown') { e.preventDefault(); F.hi = Math.min(F.hi + 1, F.suggestions.length - 1); drawSug(); } else if (e.key === 'ArrowUp') { e.preventDefault(); F.hi = Math.max(F.hi - 1, 0); drawSug(); } else if (e.key === 'Enter') {
      e.preventDefault();
      if (F.hi >= 0) pick(F.hi); else { showSug(false); F.hi = -1; }
    }
  });
  nameEl.addEventListener('blur', () => setTimeout(() => showSug(false), 200));
  nameEl.addEventListener('focus', () => { if (F.suggestions.length && !product) { drawSug(); showSug(true); } });
  sugEl.addEventListener('mousedown', (e) => { const row = e.target.closest('[data-si]'); if (!row) return; e.preventDefault(); pick(Number(row.dataset.si)); });
  sugX.addEventListener('mousedown', (e) => { e.preventDefault(); showSug(false); F.hi = -1; });

  // الكود
  const skuEl = $('[data-sku]');
  skuEl.addEventListener('input', () => { F.sku = skuEl.value; F.skuIsAuto = false; });
  async function generateSku() {
    const btn = $('[data-skuref]');
    btn?.querySelector('svg')?.classList.add('animate-spin');
    try {
      const r = await api.get('/api/products/next-sku', { quiet: true });
      F.sku = r.sku;
      F.skuIsAuto = true;
      skuEl.value = F.sku;
    } catch (_) {
      toast('خطأ في توليد كود المنتج', 'err');
    } finally {
      btn?.querySelector('svg')?.classList.remove('animate-spin');
    }
  }
  $('[data-skuref]')?.addEventListener('click', () => {
    if (!F.sku) { generateSku(); return; }
    const ps = parseSku(F.sku);
    if (!ps) { toast('صيغة الكود غير صحيحة', 'err'); return; }
    F.sku = `${getNextLetter(ps.letter)}${ps.number + 1}`;
    F.skuIsAuto = true;
    skuEl.value = F.sku;
  });

  // المجهز بالبحث
  const supInp = $('[data-supinp]');
  const supList = $('[data-suplist]');
  let supOpen = false;
  const drawSup = (term) => {
    const t = String(term || '').toLowerCase();
    const list = t ? suppliers.filter((s) => String(s.name || '').toLowerCase().includes(t) || String(s.code || '').toLowerCase().includes(t)) : suppliers;
    supList.innerHTML = list.length ? list.map((s) => `<div data-sid="${s.id}" class="px-3 py-2 cursor-pointer hover:bg-blue-50 ${String(F.supplierId) === String(s.id) ? 'bg-blue-100 font-medium' : ''}">
        <span class="text-gray-500">[${esc(s.code)}]</span> ${esc(s.name)}</div>`).join('') : '<div class="px-3 py-2 text-gray-500 text-sm">لا توجد نتائج</div>';
  };
  supInp.addEventListener('focus', () => { supOpen = true; supInp.value = ''; drawSup(''); supList.classList.remove('hidden'); });
  supInp.addEventListener('input', () => { drawSup(supInp.value); supList.classList.remove('hidden'); });
  supInp.addEventListener('blur', () => setTimeout(() => { supOpen = false; supList.classList.add('hidden'); supInp.value = supLabel(); }, 300));
  supList.addEventListener('mousedown', (e) => {
    const row = e.target.closest('[data-sid]');
    if (!row) return;
    e.preventDefault();
    F.supplierId = Number(row.dataset.sid);
    supList.classList.add('hidden');
    supOpen = false;
    supInp.value = supLabel();
    supInp.blur();
  });

  // سعر الوحدة: يُكتب نصاً ويُعتمد عند الخروج
  const ucEl = $('[data-ucost]');
  ucEl.addEventListener('input', () => {
    const v = ucEl.value;
    if (v === '' || /^\d*\.?\d*$/.test(v)) F.unitCostStr = v; else ucEl.value = F.unitCostStr;
  });
  ucEl.addEventListener('blur', () => { F.unitCost = F.unitCostStr === '' ? 0 : Number(F.unitCostStr) || 0; update(); });
  ucEl.addEventListener('focus', () => ucEl.select());

  // التعبئة: تغييرها يُبقي سعر القطعة ويعيد حساب الكارتون
  const packEl = $('[data-pack]');
  packEl.addEventListener('input', () => {
    const v = packEl.value;
    if (v !== '' && !/^\d+$/.test(v)) { packEl.value = F.packSizeStr; return; }
    F.packSizeStr = v;
  });
  packEl.addEventListener('blur', () => {
    let n = Number(F.packSizeStr) || 0;
    if (n < 1) { n = 1; F.packSizeStr = '1'; packEl.value = '1'; }
    if (n === F.packSize) return;
    const curUnit = F.pieceAuto ? autoPiece() : 0;
    F.packSize = n;
    if (curUnit > 0) setSell(Math.round(curUnit * n));
    update();
  });
  packEl.addEventListener('focus', () => packEl.select());

  let freight = 0; // حصة النقل عند بدء الكتابة: لا تضيع بين رقم وآخر
  $('[data-exp]').addEventListener('focus', () => { freight = Number(F.expenses) || 0; });
  $('[data-exp]').addEventListener('input', (e) => { setExtra(e.target.value === '' ? 0 : Number(e.target.value), freight); update(); });
  // سعر البيع الكلي: يُعتمد عند الخروج من الحقل
  const sellEl = $('[data-sell]');
  ['input', 'blur'].forEach((ev) => sellEl.addEventListener(ev, () => { setSell(sellEl.value === '' ? 0 : Number(sellEl.value)); update(); }));
  sellEl.addEventListener('focus', () => sellEl.select());
  $('[data-usdsplit]').addEventListener('change', (e) => {
    F.usdSplit = e.target.checked;
    F.sellUsd = F.usdSplit ? (autoUsd() || '') : ''; // عند الفصل يبدأ من السعر المحسوب، وعند الربط يتبع الدينار
    F.pieceUsd = F.usdSplit && F.packSize > 1 ? (autoPieceUsd() || '') : '';
    update();
  });
  $('[data-sellusd]').addEventListener('input', (e) => {
    const v = Number(e.target.value) || 0;
    if (!F.usdSplit && v) setSell(iqdOf(v));
    F.sellUsd = F.usdSplit ? v || '' : '';
    update();
  });
  $('[data-pieceusd]').addEventListener('input', (e) => {
    const v = Number(e.target.value) || 0;
    if (F.usdSplit) F.pieceUsd = v || '';
    else if (v) { F.piece = iqdOf(v); if (!F.sell) setSell(F.piece * qtyOf()); F.pieceAuto = F.piece === autoPiece(); }
    update();
  });
  ['[data-sellusd]', '[data-pieceusd]'].forEach((q) => { $(q).addEventListener('focus', (e) => e.target.select()); $(q).addEventListener('blur', () => update()); });
  $('[data-active]')?.addEventListener('change', (e) => { F.isActive = e.target.checked; });

  // ===== حقول الملخص =====
  const qtyOf = () => Number(F.packSize) || 0;
  function setUnitCost(uc) { F.unitCost = uc; F.unitCostStr = fmtUnitCost(uc); }
  function netCostChange(v) { const q = qtyOf(); if (q > 0) setUnitCost(v / q); }
  function totalCostChange(v) {
    const q = qtyOf();
    const rate = Number(F.marketRate) || 1500;
    const base = v - (Number(F.expenses) || 0) - (Number(F.actual) || 0);
    if (q > 0) setUnitCost(F.currency === 'USD' ? base / (q * rate) : base / q);
  }
  const netEl = $('[data-net]');
  netEl.addEventListener('input', () => { netCostChange(netEl.value === '' ? 0 : Number(netEl.value)); update(); });
  netEl.addEventListener('blur', () => { netCostChange(netEl.value === '' ? 0 : Number(netEl.value)); update(); });
  const totEl = $('[data-total]');
  totEl.addEventListener('blur', () => { totalCostChange(totEl.value === '' ? 0 : Number(totEl.value)); update(); });
  const unitEl = $('[data-unit]');
  unitEl.addEventListener('focus', () => unitEl.select());
  // كتابة سعر القطعة تجعله مستقلاً؛ مسحه يرجعه محسوباً؛ وإن كان الكارتون بلا سعر يُحسب منه
  const pieceChange = (el) => {
    const v = el.value === '' ? 0 : Math.round(Number(el.value) || 0);
    if (v && !F.sell) setSell(v * qtyOf());
    F.piece = v;
    F.pieceAuto = !v || v === autoPiece();
    update();
  };
  unitEl.addEventListener('blur', () => pieceChange(unitEl));
  const pieceEl = $('[data-piece]');
  pieceEl.addEventListener('focus', () => pieceEl.select());
  pieceEl.addEventListener('blur', () => pieceChange(pieceEl));
  const cartonEl = $('[data-carton]');
  cartonEl.addEventListener('focus', () => cartonEl.select());
  cartonEl.addEventListener('blur', () => { setSell(cartonEl.value === '' ? 0 : Number(cartonEl.value)); update(); });
  $('[data-warnfix]').addEventListener('click', (e) => { netCostChange(Number(e.currentTarget.dataset.raw) || 0); update(); });
  $('[data-sumtoggle]').addEventListener('click', () => {
    F.summaryOpen = !F.summaryOpen;
    const box = $('[data-sumbox]');
    box.classList.toggle('hidden', !F.summaryOpen);
    box.classList.toggle('mt-2', F.summaryOpen);
    S('mchev').innerHTML = ic(F.summaryOpen ? 'chevron-up' : 'chevron-down', 'w-4 h-4 text-gray-400');
  });

  // ===== النسخ والحفظ =====
  const copyProductText = () => {
    const d = D();
    copyText(productText(F.name || 'اسم المنتج', F.sku || 'SKU', d.carton, F.packSize, d.unitPrice))
      .then((ok) => toast(ok ? 'تم نسخ النص!' : 'فشل النسخ', ok ? 'ok' : 'err'));
  };
  $('[data-copy]').addEventListener('click', copyProductText);

  const saveBtn = $('[data-save]');
  const copyAddBtn = $('[data-copyadd]');
  async function save() {
    if (F.saving) return;
    if (!F.name.trim()) { toast('يرجى إدخال اسم المنتج', 'err'); return; }
    if (!F.sku.trim()) { toast('يرجى إدخال كود المنتج', 'err'); return; }
    F.saving = true;
    busy(saveBtn, true);
    copyAddBtn.disabled = true;
    const d = D();
    const data = {
      name: F.name,
      sku: F.sku,
      supplier_id: F.supplierId || null,
      pack_size: F.packSize,
      unit_cost: F.unitCost,
      unit_cost_currency: F.currency,
      expenses_iqd: F.expenses,
      actual_expenses_iqd: F.actual,
      unit_price_iqd: d.unitPrice,
      cost_iqd: Math.round(d.total),
      sell_price_iqd: F.sell,
      sell_price_usd: F.usdSplit ? F.sellUsd || null : null,
      unit_price_usd: F.usdSplit ? F.pieceUsd || null : null,
      is_active: F.isActive,
      auto_disable_at_zero: F.autoDisable,
    };
    try {
      if (product) {
        await api.put(`/api/products/${product.id}`, data);
        toast('تم تحديث المنتج بنجاح', 'ok');
        if (onSaved) onSaved({ edited: product.id });
        modal.close();
      } else {
        const created = await api.post('/api/products', { ...data, sku_auto: F.skuIsAuto });
        if (created.sku_reassigned) toast(`⚠️ الكود ${created.requested_sku} كان محجوزاً — أُسند تلقائياً: ${created.sku}`, 'warn', 6000);
        toast('تم إضافة المنتج بنجاح', 'ok');
        // تفريغ للمنتج التالي (مثل البرنامج الحالي: النافذة تبقى للإضافة المتتالية)
        F.name = '';
        nameEl.value = '';
        setUnitCost(0);
        F.unitCostStr = '';
        ucEl.value = '';
        F.expenses = 0;
        F.actual = 0;
        $('[data-exp]').value = '';
        F.sell = 0;
        sellEl.value = '';
        F.piece = 0;
        F.pieceAuto = true;
        F.sellUsd = '';
        F.pieceUsd = '';
        F.usdSplit = false;
        $('[data-usdsplit]').checked = false;
        $('[data-sellusd]').value = '';
        $('[data-pieceusd]').value = '';
        update();
        await generateSku();
        if (onSaved) onSaved({ created });
      }
    } catch (_) {
      /* الخطأ يظهر برسالة الخادم */
    } finally {
      F.saving = false;
      busy(saveBtn, false);
      copyAddBtn.disabled = false;
    }
  }
  saveBtn.addEventListener('click', save);
  copyAddBtn.addEventListener('click', () => { copyProductText(); save(); });
  $('[data-cancel]').addEventListener('click', () => modal.close());

  const modal = twModal({
    title: product ? 'تعديل المنتج' : 'إضافة منتج جديد', size: 'xl', closeOnOverlay: false, body: root,
  });
  update();
  if (!product && !F.sku) generateSku();

  // كلفة FIFO الفعلية (متوسط مرجّح على الدفعات المتبقية) + ملء «كلف إضافية» من النقل الموزَّع مرة واحدة
  if (product && product.id) {
    api.get(`/api/products/${product.id}/fifo-batches`, { quiet: true }).then((rows) => {
      let totalQty = 0;
      let sumIqd = 0;
      let sumLanded = 0;
      for (const b of Array.isArray(rows) ? rows : []) {
        const q = Number(b.qty_remaining) || 0;
        totalQty += q;
        sumIqd += q * (Number(b.cost_price_iqd) || 0);
        sumLanded += q * (Number(b.landed_per_unit_iqd) || 0);
      }
      if (totalQty > 0) {
        F.fifoCost = Math.round(sumIqd / totalQty);
        F.fifoQty = totalQty;
        F.fifoLanded = Math.round(sumLanded / totalQty);
        if (F.fifoLanded > 0) F.expenses = F.fifoLanded;
        if (root.isConnected) update();
      }
    }).catch(() => {});
  }
  return modal;
}
