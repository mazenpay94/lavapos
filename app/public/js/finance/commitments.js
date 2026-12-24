// © 2026 Lava Tools — MIT License (see LICENSE)
// الالتزامات بنفس شكل البرنامج الحالي: البطاقات، الأصل وفروعه («دين» على الموظف معكوس)، الدفعة، التخطي، تصفير الذمة، التسوية اليدوية
import { api } from '../api.js';
import { esc, toast } from '../ui.js';
import {
  twModal, twConfirm, btn, busy,
} from '../tw.js';
import {
  ic, fmtAmount, fmtN, fmtD, card, badge, emptyState, spinner, labelCls, amountInput, bindGrouped, todayStr, mainBox, submitBtn,
} from './kit.js';

const S = {
  showInactive: false, expanded: null, showAll: false, sec: sessionStorage.getItem('fin_csec') || 'expenses',
};
// القسمان: العمال = تصنيف «عمال»، والمصاريف = الباقي. الفرعي يتبع قسم أصله دائماً
const SECS = [['expenses', 'مصاريف'], ['workers', 'عمال']];
const secOfCat = (cat) => (cat === 'WORKERS' ? 'workers' : 'expenses');
const setSec = (s) => { S.sec = s; sessionStorage.setItem('fin_csec', s); };

const commitmentLabel = (c) => (c && c.parent_title ? `${c.parent_title} / ${c.title}` : (c && c.title) || '');
// فرع اسمه يبدأ بـ«دين» = دين على الموظف (مطلوب منه)
const isDebt = (c) => !!(c && c.parent_id) && String(c.title || '').trim().startsWith('دين');
const curLabel = (c) => (c.currency_code === 'IQD' ? 'د.ع' : '$');
const isDue = (x) => !!x.next_due_date && x.next_due_date <= todayStr();

function groupCommitments(list) {
  const ids = new Set(list.map((c) => c.id));
  const kidsOf = new Map();
  for (const c of list) {
    if (c.parent_id && ids.has(c.parent_id)) {
      if (!kidsOf.has(c.parent_id)) kidsOf.set(c.parent_id, []);
      kidsOf.get(c.parent_id).push(c);
    }
  }
  return list.filter((c) => !(c.parent_id && ids.has(c.parent_id))).map((c) => {
    const kids = kidsOf.get(c.id) || [];
    const counted = [c, ...kids.filter((k) => k.is_active && k.currency_code === c.currency_code)];
    const known = counted.filter((x) => x.is_amount_known);
    const bal = (x) => { const b = Number(x.credit_balance) || 0; return isDebt(x) ? -b : b; };
    const hasDebt = counted.some(isDebt);
    const balance = counted.reduce((s, x) => s + bal(x), 0);
    const amt = known.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const total = known.filter((x) => !isDebt(x)).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const dues = counted.filter((x) => x.next_due_date).map((x) => x.next_due_date);
    const dueBalance = counted.reduce((s, x) => { const b = bal(x); return s + (isDue(x) ? b : Math.max(b, 0)); }, 0);
    const notDueDebt = counted.filter((x) => !isDue(x) && bal(x) < 0);
    const upcoming = notDueDebt.length ? { amount: notDueDebt.reduce((s, x) => s + Math.abs(bal(x)), 0), date: notDueDebt.map((x) => x.next_due_date).sort()[0] } : null;
    const combined = counted.length > 1;
    return {
      c, kids, balance: combined ? dueBalance : balance, amt, total, hasKnown: known.length > 0,
      isOverdue: !!c.is_active && dueBalance < 0, dueFuture: dues.length > 0 && dues.every((d) => d > todayStr()), combined, hasDebt,
      upcoming: combined ? upcoming : null,
    };
  });
}

const fmt = (n) => new Intl.NumberFormat('en-US').format(n);
function balanceView(c, balance, amt, isDueFuture, combined, netDebt = false) {
  const cur = curLabel(c);
  if (balance > 0 && netDebt) {
    return `<div class="flex flex-col mt-0.5"><span class="text-sm font-bold text-purple-700">صافي عليه: ${fmt(balance)} ${cur}</span>${isDueFuture ? '<span class="text-xs text-gray-400 mt-0.5">غير مستحق بعد</span>' : ''}</div>`;
  }
  if (balance > 0) {
    return `<div class="flex flex-col mt-0.5"><span class="text-sm font-bold text-green-600">✓ مسدد بالكامل</span>
      <span class="text-sm font-bold text-blue-600 mt-0.5">سلفة بذمته: ${fmt(balance)} ${cur}</span>${isDueFuture ? '<span class="text-xs text-gray-400 mt-0.5">غير مستحق بعد</span>' : ''}</div>`;
  }
  if (balance < 0) {
    const remaining = Math.abs(balance);
    return `<div class="flex flex-col mt-0.5"><span class="text-sm font-bold ${isDueFuture ? 'text-orange-500' : 'text-red-600'}">متبقي: ${fmt(remaining)} ${cur}</span>
      ${!combined && remaining < amt ? `<span class="text-xs text-green-600">مدفوع ${fmt(amt - remaining)} ${cur}</span>` : ''}
      ${isDueFuture ? '<span class="text-xs text-gray-400">غير مستحق بعد</span>' : ''}</div>`;
  }
  return `<div class="flex flex-col mt-0.5"><span class="text-sm font-bold text-green-600">✓ مسدد بالكامل</span>${isDueFuture ? '<span class="text-xs text-gray-400">غير مستحق بعد</span>' : ''}</div>`;
}
function debtView(c, balance, amt) {
  const cur = curLabel(c);
  if (balance < 0) {
    const owed = Math.abs(balance);
    return `<div class="flex flex-col mt-0.5"><span class="text-sm font-bold text-purple-700">دين عليه: ${fmt(owed)} ${cur}</span>
      ${owed < amt ? `<span class="text-xs text-green-600">سدّد ${fmt(amt - owed)} ${cur}</span>` : ''}</div>`;
  }
  return `<div class="flex flex-col mt-0.5"><span class="text-sm font-bold text-green-600">✓ الدين مسدّد</span>
    ${balance > 0 ? `<span class="text-sm font-bold text-blue-600 mt-0.5">زايد إله: ${fmt(balance)} ${cur}</span>` : ''}</div>`;
}

const WEEK = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
const RECUR = {
  WEEKLY: ['أسبوعي', 'warning', 'refresh-cw'], MONTHLY: ['شهري', 'new', 'calendar'], YEARLY: ['سنوي', 'default', 'clock'], ONE_TIME: ['مرة واحدة', 'secondary', 'file-text'],
};
const CAT_EMOJI = {
  RENT: '🏠', WORKERS: '👷', ADS: '📢', TRANSPORT: '🚛', REMITTANCE: '💸',
};

function rowHtml({
  c, g, child, isOverdue,
}, ctx) {
  const isAdmin = ctx.isAdmin;
  const inParent = child && c.is_active && c.currency_code === g.c.currency_code;
  const debt = child && isDebt(c);
  const counter = child
    ? {
      balance: Number(c.credit_balance) || 0, amt: Number(c.amount), dueFuture: !!c.next_due_date && c.next_due_date > todayStr(), show: c.is_amount_known, combined: false, upcoming: null,
    }
    : {
      balance: g.balance, amt: g.amt, dueFuture: g.dueFuture, show: g.hasKnown, combined: g.combined, upcoming: g.upcoming,
    };
  const r = RECUR[c.recurrence_type] || RECUR.ONE_TIME;
  let amountHtml;
  if (c.is_amount_known || counter.show) {
    amountHtml = `<div>${c.is_amount_known ? `<span class="text-lg font-bold text-gray-900">${fmtAmount(Number(c.amount), c.currency_code)}</span>` : '<span class="text-sm text-gray-400 italic">مبلغ غير محدد</span>'}
      ${counter.combined ? `<div class="text-sm font-bold text-gray-700">الكلي: ${fmtAmount(g.total, c.currency_code)}</div>` : ''}
      ${inParent ? `<div class="text-xs text-gray-400 mt-0.5">${debt ? `دين على ${esc(g.c.title)} — ينطرح من عدّاده` : `ضمن عدّاد ${esc(g.c.title)}`}</div>` : ''}
      ${counter.combined
    ? `${c.is_amount_known ? balanceView(c, Number(c.credit_balance) || 0, Number(c.amount), !!c.next_due_date && c.next_due_date > todayStr(), false) : ''}
          <div class="mt-1 pt-1 border-t border-gray-200"><div class="text-xs text-gray-500">المجموع مع الفروع</div>
            ${counter.show ? balanceView(c, counter.balance, counter.amt, counter.dueFuture, true, g.hasDebt) : ''}
            ${counter.upcoming ? `<div class="text-xs text-orange-500 mt-0.5">قادم ${fmtD(counter.upcoming.date)}: ${fmtAmount(counter.upcoming.amount, c.currency_code)}</div>` : ''}</div>`
    : (counter.show ? (debt ? debtView(c, counter.balance, counter.amt) : balanceView(c, counter.balance, counter.amt, counter.dueFuture, false)) : '')}</div>`;
  } else amountHtml = '<span class="text-sm text-gray-400 italic">مبلغ غير محدد</span>';

  // المثال الجاهز: ظاهر بلا أي حساب حتى يُفعَّل
  const ex = !!c.is_example;
  if (ex) amountHtml = c.is_amount_known ? `<span class="text-lg font-bold text-gray-500">${fmtAmount(Number(c.amount), c.currency_code)}</span>` : '<span class="text-sm text-gray-400 italic">مبلغ غير محدد</span>';
  const actions = ex ? [
    btn('secondary', 'sm', ic('edit-2', 'w-3 h-3'), 'data-act="edit" title="تعديل"'),
    isAdmin ? btn('danger', 'sm', ic('trash-2', 'w-3 h-3'), 'data-act="del" title="حذف"') : '',
  ].join('') : [
    c.is_active && Number(c.paid_this_cycle || 0) > 0 ? btn('ghost', 'sm', ic('minus-circle', 'w-3 h-3'), `data-act="reset" title="تصفير الذمة"`, 'text-orange-600 hover:text-orange-700') : '',
    c.is_active && c.recurrence_type !== 'ONE_TIME' ? btn('ghost', 'sm', ic('refresh-cw', 'w-3 h-3'), 'data-act="skip" title="تخطي هذا الاستحقاق"') : '',
    !child && !c.parent_id ? btn('ghost', 'sm', ic('plus', 'w-3 h-3'), 'data-act="sub" title="إضافة التزام فرعي"', 'text-blue-600 hover:text-blue-700') : '',
    btn('secondary', 'sm', ic('edit-2', 'w-3 h-3'), 'data-act="edit" title="تعديل"'),
    btn(c.is_active ? 'ghost' : 'primary', 'sm', c.is_active ? ic('lock', 'w-3 h-3') : ic('check-circle', 'w-3 h-3'), `data-act="toggle" title="${c.is_active ? 'إيقاف' : 'تفعيل'}"`),
    isAdmin ? btn('ghost', 'sm', ic('wand-2', 'w-3 h-3'), 'data-act="adjust" title="تسوية يدوية (سلفة / خصم / زيادة)"', 'text-purple-600 hover:text-purple-700') : '',
    isAdmin ? btn('danger', 'sm', ic('trash-2', 'w-3 h-3'), 'data-act="del" title="حذف"') : '',
  ].join('');

  return `<div data-cid="${c.id}" class="${!c.is_active && !ex ? 'opacity-50' : ''}">
    <div data-toggle class="${child ? 'pr-12 pl-4 border-r-4 border-blue-100' : 'px-4'} py-3 flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-2 cursor-pointer hover:bg-gray-50 ${isOverdue ? 'bg-red-50' : child ? 'bg-gray-50/60' : ''}">
      <div class="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${!c.is_active ? 'bg-gray-200 text-gray-500' : isOverdue ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}">${ic(r[2], 'w-5 h-5')}</div>
      <div class="flex-1 min-w-[55%] sm:min-w-0">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="font-bold text-gray-900">${esc(child ? c.title : commitmentLabel(c))}</span>${badge(r[0], r[1])}
          ${ex ? badge('غير مفعّل', 'secondary') : !c.is_active ? badge('متوقف', 'danger') : ''}${isOverdue ? badge('مستحق!', 'danger') : ''}
          ${g.kids.length > 0 && !child ? `<span class="text-xs text-blue-600">+${g.kids.length} فرعي</span>` : ''}
          ${c.expense_category && c.expense_category !== 'OTHER' ? `<span class="text-xs text-gray-400">${CAT_EMOJI[c.expense_category] || '📋'}</span>` : ''}
        </div>
        <input type="text" data-desc value="${esc(c.description || '')}" placeholder="ملاحظة..." class="text-xs text-gray-500 bg-transparent border-b border-transparent hover:border-gray-300 focus:border-blue-400 focus:outline-none w-full max-w-[200px] py-0.5 mt-0.5 placeholder-gray-300">
      </div>
      <div class="flex items-center gap-2 flex-shrink-0" data-stop>
        <div class="min-w-[120px]">${amountHtml}</div>
        ${ex ? btn('primary', 'sm', `${ic('check-circle', 'w-3 h-3')}تفعيل`, 'data-act="toggle" title="تفعيل"') : btn('danger', 'sm', ic('credit-card', 'w-3 h-3'), 'data-act="pay" title="تسجيل دفعة"')}
      </div>
      <div class="text-left flex-shrink-0 w-auto sm:w-28">${c.next_due_date ? `<div><p class="text-sm font-medium ${isOverdue ? 'text-red-600' : 'text-gray-700'}">${fmtD(c.next_due_date)}</p>
        <p class="text-xs text-gray-400">${c.recurrence_type === 'WEEKLY' ? `كل ${WEEK[c.recurrence_day ?? 0]}` : c.recurrence_type === 'MONTHLY' ? `يوم ${c.recurrence_day} بالشهر` : ''}</p></div>` : '<span class="text-xs text-gray-400">-</span>'}</div>
      <div class="flex items-center gap-1 flex-shrink-0" data-stop>${actions}</div>
    </div>
    ${S.expanded === c.id ? `<div class="bg-gray-50 px-6 py-3 border-t border-gray-200" data-pays><div class="text-center py-4">${spinner()}</div></div>` : ''}
  </div>`;
}

export async function renderCommitments(el, ctx) {
  el.innerHTML = `<div class="flex items-center justify-center py-12">${spinner('lg')}</div>`;
  let d;
  try { d = await api.get('/api/commitments'); } catch (_) { el.innerHTML = ''; return; }
  if (!el.isConnected) return;
  const everything = d.rows;
  const parents = new Map(everything.map((c) => [c.id, c]));
  const secOf = (c) => secOfCat((parents.get(c.parent_id) || c).expense_category);
  const all = everything.filter((c) => secOf(c) === S.sec);
  const workers = S.sec === 'workers';
  const dueIn = (s) => groupCommitments(everything.filter((c) => c.is_active && secOf(c) === s)).filter((g) => g.isOverdue).length;
  const activeComms = all.filter((c) => c.is_active);
  const totalMonthly = activeComms.filter((c) => c.is_amount_known && c.currency_code === 'IQD' && !isDebt(c)).reduce((s, c) => {
    const a = Number(c.amount) || 0;
    if (c.recurrence_type === 'WEEKLY') return s + a * 4;
    if (c.recurrence_type === 'MONTHLY') return s + a;
    if (c.recurrence_type === 'YEARLY') return s + a / 12;
    return s + a;
  }, 0);
  const totalOwed = activeComms.reduce((s, c) => {
    if (c.currency_code !== 'IQD' || isDebt(c)) return s;
    const b = Number(c.credit_balance) || 0;
    return b < 0 ? s + Math.abs(b) : s;
  }, 0);
  const shown = all.filter((c) => S.showInactive || c.is_active || c.is_example);
  const rows = groupCommitments(shown).flatMap((g) => [
    {
      c: g.c, g, child: false, isOverdue: g.isOverdue,
    },
    ...g.kids.map((k) => ({
      c: k, g, child: true, isOverdue: k.is_active && !isDebt(k) && (Number(k.credit_balance) || 0) < 0 && isDue(k),
    })),
  ]);
  el.innerHTML = `<div class="space-y-4">
    <div class="flex flex-wrap gap-2 border-b border-gray-200 pb-2">${SECS.map(([id, label]) => { const n = dueIn(id); return `<button type="button" data-csec="${id}" class="px-3 py-1.5 text-sm rounded-lg transition-colors whitespace-nowrap ${S.sec === id ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100'}">${label}${n ? ` (${n})` : ''}</button>`; }).join('')}</div>
    <div class="flex items-center justify-between"><div class="flex items-center gap-3">
      ${btn('primary', 'sm', `${ic('plus')}${workers ? 'إضافة عامل' : 'إضافة مصروف ثابت'}`, 'data-add')}
      <label class="flex items-center gap-2 text-sm text-gray-600 cursor-pointer"><input type="checkbox" data-inactive ${S.showInactive ? 'checked' : ''} class="rounded border-gray-300">عرض المتوقفة</label>
    </div></div>
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div class="bg-blue-50 border border-blue-200 rounded-lg p-4"><p class="text-sm text-blue-600">${workers ? 'عدد العمال' : 'عدد المصاريف'}</p><p class="text-2xl font-bold text-blue-800">${groupCommitments(activeComms).length}</p></div>
      <div class="bg-orange-50 border border-orange-200 rounded-lg p-4"><p class="text-sm text-orange-600">المستحق عليّ (د.ع)</p><p class="text-2xl font-bold text-orange-800">${fmtAmount(totalOwed)}</p></div>
      <div class="bg-green-50 border border-green-200 rounded-lg p-4"><p class="text-sm text-green-600">تقدير شهري (د.ع)</p><p class="text-2xl font-bold text-green-800">${fmtAmount(totalMonthly)}</p></div>
    </div>
    ${shown.some((c) => c.is_example) ? '<p class="text-sm text-gray-500" data-exnote>الالتزامات غير المفعّلة أمثلة جاهزة، لا تُحسب ولا تنقص شيئاً. عدّل الاسم والمبلغ كما يناسبك ثم اضغط «تفعيل».</p>' : ''}
    ${card(rows.length ? `<div class="divide-y divide-gray-100">${rows.map((x) => rowHtml(x, ctx)).join('')}</div>`
    : (workers ? emptyState('لا يوجد عمال', 'أضف كل عامل براتبه وموعد استحقاقه') : emptyState('لا توجد مصاريف ثابتة', 'أضف المصاريف المتكررة مثل الإيجار والكهرباء والإنترنت')), '', 'none')}
  </div>`;
  const reload = () => renderCommitments(el, ctx);
  const byId = new Map(all.map((c) => [c.id, c]));
  el.querySelectorAll('[data-csec]').forEach((b) => b.addEventListener('click', () => { setSec(b.dataset.csec); reload(); }));
  el.querySelector('[data-add]').addEventListener('click', () => openCommitment({
    commitment: null, parent: null, workers, accounts: ctx.accounts, onSaved: reload,
  }));
  el.querySelector('[data-inactive]').addEventListener('change', (e) => { S.showInactive = e.target.checked; reload(); });
  el.querySelectorAll('[data-cid]').forEach((row) => {
    const c = byId.get(Number(row.dataset.cid));
    row.querySelector('[data-toggle]').addEventListener('click', (e) => {
      if (e.target.closest('[data-stop]') || e.target.closest('[data-desc]')) return;
      S.expanded = S.expanded === c.id ? null : c.id;
      S.showAll = false;
      reload();
    });
    const desc = row.querySelector('[data-desc]');
    desc.addEventListener('click', (e) => e.stopPropagation());
    desc.addEventListener('keydown', (e) => { if (e.key === 'Enter') desc.blur(); });
    desc.addEventListener('blur', async () => {
      const v = desc.value.trim();
      if (v !== (c.description || '')) { try { await api.put(`/api/commitments/${c.id}`, { description: v || null }); c.description = v; } catch (_) { /* */ } }
    });
    row.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const act = b.dataset.act;
      if (act === 'pay') openPayment({ commitment: c, accounts: ctx.accounts, onSaved: () => { reload(); if (ctx.onCash) ctx.onCash(); } });
      else if (act === 'edit') openCommitment({
        commitment: c, parent: null, workers, accounts: ctx.accounts, onSaved: (cat) => { if (!c.parent_id) setSec(secOfCat(cat)); reload(); },
      });
      else if (act === 'sub') openCommitment({ commitment: null, parent: c, workers, accounts: ctx.accounts, onSaved: reload });
      else if (act === 'adjust') openAdjust({ commitment: c, onSaved: reload });
      else if (act === 'toggle') {
        await api.put(`/api/commitments/${c.id}`, { is_active: !c.is_active });
        toast(c.is_active ? 'تم إيقاف الالتزام' : 'تم تفعيل الالتزام', 'ok'); reload();
      } else if (act === 'skip') {
        if (!(await twConfirm(`تخطي استحقاق "${c.title}" ليوم ${c.next_due_date ? fmtD(c.next_due_date) : ''}؟\n\nسيتم نقل تاريخ الاستحقاق للدورة القادمة بدون تسجيل دفعة.`, { confirmText: 'تخطي' }))) return;
        await api.post(`/api/commitments/${c.id}/skip`, {}); toast('تم تخطي الاستحقاق', 'ok'); reload();
      } else if (act === 'reset') {
        if (!(await twConfirm(`تصفير ذمة "${c.title}"؟\n\nالرصيد الحالي: ${fmtN(Number(c.credit_balance || 0))} د.ع\nسيتم إرجاع الذمة إلى صفر.`, { confirmText: 'تصفير' }))) return;
        await api.post(`/api/commitments/${c.id}/reset-balance`, {}); toast('تم تصفير الذمة', 'ok'); reload();
      } else if (act === 'del') {
        const kids = all.filter((k) => k.parent_id === c.id).length;
        const msg = kids > 0 ? `هل أنت متأكد من حذف هذا الالتزام؟\nسيُحذف معه ${kids} التزام فرعي مع دفعاتها.` : 'هل أنت متأكد من حذف هذا الالتزام؟';
        if (!(await twConfirm(msg, { variant: 'danger', confirmText: 'حذف' }))) return;
        await api.del(`/api/commitments/${c.id}`); toast('تم الحذف', 'ok'); reload(); if (ctx.onCash) ctx.onCash();
      }
    }));
  });
  if (S.expanded && byId.has(S.expanded)) loadPayments(el.querySelector(`[data-cid="${S.expanded}"] [data-pays]`), byId.get(S.expanded), ctx, reload);
}

async function loadPayments(box, c, ctx, reload) {
  if (!box) return;
  let rows = [];
  try { rows = (await api.get(`/api/commitments/${c.id}/payments`)).rows; } catch (_) { rows = []; }
  if (!box.isConnected) return;
  const list = rows.slice(0, S.showAll ? rows.length : 5);
  box.innerHTML = `<div class="flex items-center justify-between mb-2"><h4 class="text-sm font-bold text-gray-700">سجل الدفعات (${c.payment_count || 0}) - إجمالي: ${fmtAmount(Number(c.total_paid) || 0, c.currency_code)}</h4></div>
    ${rows.length ? `<table class="w-full text-sm"><thead><tr class="text-gray-500"><th class="text-right py-1">التاريخ</th><th class="text-right py-1">المبلغ</th><th class="text-right py-1">الملاحظة</th><th class="text-right py-1">بواسطة</th>${ctx.isAdmin ? '<th class="text-center py-1">حذف</th>' : ''}</tr></thead>
      <tbody class="divide-y divide-gray-200">${list.map((p) => `<tr><td class="py-1.5 text-gray-600">${fmtD(p.paid_at)}</td><td class="py-1.5 font-medium">${fmtAmount(Number(p.amount), p.currency_code)}</td>
        <td class="py-1.5 text-gray-500">${esc(p.note || '-')}</td><td class="py-1.5 text-gray-500">${esc(p.created_by_name || '-')}</td>
        ${ctx.isAdmin ? `<td class="py-1.5 text-center"><button type="button" data-delp="${p.id}" class="text-red-500 hover:text-red-700">${ic('trash-2', 'w-3 h-3')}</button></td>` : ''}</tr>`).join('')}</tbody></table>
      ${rows.length > 5 && !S.showAll ? `<button type="button" data-more class="text-sm text-blue-600 hover:text-blue-800 mt-2 font-medium">عرض الكل (${rows.length} دفعة)</button>` : ''}
      ${S.showAll && rows.length > 5 ? '<button type="button" data-less class="text-sm text-gray-500 hover:text-gray-700 mt-2 font-medium">عرض أقل</button>' : ''}`
    : '<p class="text-sm text-gray-400 py-2">لا توجد دفعات بعد</p>'}`;
  box.querySelector('[data-more]')?.addEventListener('click', (e) => { e.stopPropagation(); S.showAll = true; loadPayments(box, c, ctx, reload); });
  box.querySelector('[data-less]')?.addEventListener('click', (e) => { e.stopPropagation(); S.showAll = false; loadPayments(box, c, ctx, reload); });
  box.querySelectorAll('[data-delp]').forEach((b) => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!(await twConfirm('حذف هذه الدفعة؟', { variant: 'danger', confirmText: 'حذف' }))) return;
    await api.del(`/api/commitment-payments/${b.dataset.delp}`);
    toast('تم حذف الدفعة', 'ok');
    reload();
    if (ctx.onCash) ctx.onCash();
  }));
}

const selCls = 'w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500';
const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

// ===== إضافة / تعديل التزام =====
export function openCommitment({
  commitment, parent, workers, accounts, onSaved,
}) {
  const c = commitment || {};
  const top = commitment ? !c.parent_id : !parent;
  // الإضافة بقسمها، والفرعي يتبع أصله. تعديل الأصل وحده يعرض كل التصنيفات فينتقل بين القسمين
  const pickCat = !workers || (commitment && top);
  const CATS = [['RENT', '🏠 إيجار'], ['WORKERS', '👷 عمال'], ['ADS', '📢 إعلانات'], ['TRANSPORT', '🚛 نقل'], ['OTHER', '📋 أخرى']].filter(([v]) => v !== 'WORKERS' || (commitment && top));
  const active = accounts.filter((a) => a.active);
  const primary = mainBox(active);
  const st = {
    recurrence: c.recurrence_type || 'MONTHLY',
    day: c.recurrence_day ?? 1,
    known: commitment ? !!c.is_amount_known : true,
    currency: c.currency_code || (parent ? parent.currency_code : 'IQD'),
    amount: Number(c.amount) || 0,
  };
  const box = commitment ? (c.cash_account_id || '') : (parent && parent.cash_account_id ? parent.cash_account_id : (primary ? primary.id : ''));
  const cat = c.expense_category || (parent ? parent.expense_category : 'OTHER') || 'OTHER';
  const title = commitment ? (c.parent_title ? `تعديل التزام فرعي — ${c.parent_title}` : 'تعديل التزام') : parent ? `التزام فرعي — ${parent.title}` : workers ? 'إضافة عامل' : 'إضافة مصروف ثابت';
  const dayField = () => {
    if (st.recurrence === 'WEEKLY') return `<select data-day class="${selCls}">${DAYS.map((d, i) => `<option value="${i}" ${Number(st.day) === i ? 'selected' : ''}>${d}</option>`).join('')}</select>`;
    if (st.recurrence === 'MONTHLY') return `<select data-day class="${selCls}">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${Number(st.day) === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>`;
    return `<input type="number" data-day value="${Number(st.day) || 1}" class="${selCls}">`;
  };
  const m = twModal({
    title,
    size: 'md',
    body: `<form class="space-y-4" data-form>
      ${!commitment && parent ? `<div class="bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-sm text-blue-800">يُضاف تحت <span class="font-bold">${esc(parent.title)}</span> — رصيده ينحسب ضمن عدّاد ${esc(parent.title)}</div>` : ''}
      <div><label class="${labelCls}">${workers && top ? 'اسم العامل *' : 'العنوان *'}</label><input type="text" data-title value="${esc(c.title || '')}" required class="${selCls}" placeholder="${parent && !commitment ? 'مثل: شهري، مكافأة...' : workers ? 'مثل: أحمد...' : 'مثل: إيجار المحل، كهرباء...'}"></div>
      <div><label class="${labelCls}">الوصف</label><input type="text" data-desc value="${esc(c.description || '')}" placeholder="وصف إضافي (اختياري)" class="${selCls}"></div>
      <div class="grid grid-cols-2 gap-4">
        <div><label class="${labelCls}">نوع التكرار</label><select data-rec class="${selCls}">
          <option value="WEEKLY" ${st.recurrence === 'WEEKLY' ? 'selected' : ''}>أسبوعي</option><option value="MONTHLY" ${st.recurrence === 'MONTHLY' ? 'selected' : ''}>شهري</option>
          <option value="YEARLY" ${st.recurrence === 'YEARLY' ? 'selected' : ''}>سنوي</option><option value="ONE_TIME" ${st.recurrence === 'ONE_TIME' ? 'selected' : ''}>مرة واحدة</option></select></div>
        <div><label class="${labelCls}" data-day-lbl></label><div data-day-box></div></div>
      </div>
      <div><label class="flex items-center gap-2 mb-2"><input type="checkbox" data-known ${st.known ? 'checked' : ''} class="rounded border-gray-300"><span class="text-sm font-medium text-gray-700">المبلغ معلوم</span></label>
        <div class="grid grid-cols-3 gap-2 ${st.known ? '' : 'hidden'}" data-amt-row><div class="col-span-2" data-amt-box></div>
          <select data-cur class="px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"><option value="IQD" ${st.currency === 'IQD' ? 'selected' : ''}>د.ع</option><option value="USD" ${st.currency === 'USD' ? 'selected' : ''}>$</option></select></div></div>
      ${pickCat ? `<div><label class="${labelCls}">تصنيف المصروف</label><select data-cat class="${selCls}">
        ${CATS.map(([v, l]) => `<option value="${v}" ${cat === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
      <div><label class="${labelCls}">الصندوق (اختياري)</label><select data-box class="${selCls}"><option value="">بدون صندوق</option>
        ${active.map((a) => `<option value="${a.id}" ${String(a.id) === String(box) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
      <div class="flex gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel', 'flex-1')}${submitBtn('primary', 'md', commitment ? 'تحديث' : 'إضافة', 'data-submit', 'flex-1')}</div>
    </form>`,
  });
  const $ = (s) => m.el.querySelector(s);
  const renderDay = () => {
    $('[data-day-lbl]').textContent = st.recurrence === 'WEEKLY' ? 'يوم الأسبوع' : st.recurrence === 'MONTHLY' ? 'يوم الشهر' : 'اليوم';
    $('[data-day-box]').innerHTML = dayField();
  };
  const renderAmt = () => {
    $('[data-amt-box]').innerHTML = amountInput('data-amt', st.currency, st.amount, 'المبلغ');
    bindGrouped($('[data-amt]'), (v) => { st.amount = v; });
  };
  renderDay(); renderAmt();
  $('[data-rec]').addEventListener('change', (e) => { st.day = Number($('[data-day]').value) || 1; st.recurrence = e.target.value; renderDay(); });
  $('[data-known]').addEventListener('change', (e) => { st.known = e.target.checked; $('[data-amt-row]').classList.toggle('hidden', !st.known); });
  $('[data-cur]').addEventListener('change', (e) => { st.currency = e.target.value; renderAmt(); });
  $('[data-cancel]').addEventListener('click', () => m.close());
  $('[data-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('[data-title]').value.trim();
    if (!t) { toast(workers && top ? 'أدخل اسم العامل' : 'أدخل عنوان الالتزام', 'err'); return; }
    const payload = {
      title: t,
      description: $('[data-desc]').value.trim() || null,
      currency_code: st.currency,
      is_amount_known: st.known,
      expense_category: pickCat ? $('[data-cat]').value : 'WORKERS',
      recurrence_type: st.recurrence,
      recurrence_day: Number($('[data-day]').value) || 0,
      cash_account_id: $('[data-box]').value ? Number($('[data-box]').value) : null,
    };
    if (st.known && st.amount > 0) payload.amount = st.amount; else if (!st.known) payload.amount = 0;
    const b = $('[data-submit]');
    busy(b, true);
    try {
      if (commitment) { await api.put(`/api/commitments/${commitment.id}`, payload); toast('تم التحديث', 'ok'); } else {
        if (parent) payload.parent_id = parent.id;
        await api.post('/api/commitments', payload); toast(parent ? 'تم إضافة الالتزام' : workers ? 'تم إضافة العامل' : 'تم إضافة المصروف', 'ok');
      }
      m.close(); onSaved(payload.expense_category);
    } catch (_) { busy(b, false); }
  });
}

// ===== تسجيل دفعة التزام =====
export function openPayment({ commitment: c, accounts, onSaved }) {
  const active = accounts.filter((a) => a.active);
  const full = Number(c.amount) || 0;
  const paidCycle = Number(c.paid_this_cycle) || 0;
  const rem = Math.max(0, full - paidCycle);
  let amount = rem > 0 ? rem : full;
  const primary = mainBox(active);
  const defBox = c.cash_account_id ? String(c.cash_account_id) : (primary ? String(primary.id) : '');
  const cur = c.currency_code === 'IQD' ? 'د.ع' : '$';
  const m = twModal({
    title: `تسجيل دفعة - ${commitmentLabel(c)}`,
    size: 'md',
    body: `<form class="space-y-4" data-form>
      <div class="bg-gray-50 p-3 rounded-lg text-sm">
        <div class="flex justify-between"><span class="text-gray-600">الالتزام:</span><span class="font-bold">${esc(commitmentLabel(c))}</span></div>
        ${c.next_due_date ? `<div class="flex justify-between mt-1"><span class="text-gray-600">تاريخ الاستحقاق:</span><span class="${c.next_due_date <= todayStr() ? 'text-red-600 font-bold' : ''}">${fmtD(c.next_due_date)}</span></div>` : ''}
        ${c.is_amount_known ? `<div class="flex justify-between mt-1"><span class="text-gray-600">المبلغ المطلوب:</span><span class="font-bold">${fmt(full)} ${cur}</span></div>` : ''}
        ${paidCycle > 0 ? `<div class="flex justify-between mt-1"><span class="text-gray-600">مدفوع في الدورة:</span><span class="font-bold text-green-600">${fmt(paidCycle)} ${cur}</span></div>` : ''}
        ${c.is_amount_known && paidCycle > 0 ? `<div class="flex justify-between mt-1 pt-1 border-t border-gray-200">${paidCycle >= full
    ? '<span class="text-gray-600 font-bold">الحالة:</span><span class="font-bold text-green-600">✅ مغطاة</span>'
    : `<span class="text-gray-600 font-bold">المتبقي:</span><span class="font-bold text-orange-600">${fmt(full - paidCycle)} ${cur}</span>`}</div>` : ''}
      </div>
      <div class="grid grid-cols-3 gap-2"><div class="col-span-2"><label class="${labelCls}">المبلغ المدفوع</label>${amountInput('data-amt', c.currency_code, amount)}</div>
        <div><label class="${labelCls}">العملة</label><select data-cur class="${selCls}"><option value="IQD" ${c.currency_code === 'IQD' ? 'selected' : ''}>د.ع</option><option value="USD" ${c.currency_code === 'USD' ? 'selected' : ''}>$</option></select></div></div>
      <div><label class="${labelCls}">الصندوق</label><select data-box class="${selCls}"><option value="">بدون صندوق</option>
        ${active.map((a) => `<option value="${a.id}" ${String(a.id) === defBox ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
      <div><label class="${labelCls}">ملاحظة</label><input type="text" data-note placeholder="ملاحظة اختيارية" class="${selCls}"></div>
      <div class="flex gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel', 'flex-1')}${submitBtn('primary', 'md', 'تسجيل الدفعة', 'data-submit', 'flex-1')}</div>
    </form>`,
  });
  const $ = (s) => m.el.querySelector(s);
  bindGrouped($('[data-amt]'), (v) => { amount = v; });
  $('[data-cancel]').addEventListener('click', () => m.close());
  $('[data-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (amount <= 0) { toast('أدخل مبلغ صحيح', 'err'); return; }
    const b = $('[data-submit]');
    busy(b, true);
    try {
      await api.post(`/api/commitments/${c.id}/payments`, {
        amount, currency_code: $('[data-cur]').value, note: $('[data-note]').value.trim() || undefined, cash_account_id: $('[data-box]').value ? Number($('[data-box]').value) : null,
      });
      toast('تم تسجيل الدفعة', 'ok');
      m.close(); onSaved();
    } catch (_) { busy(b, false); }
  });
}

// ===== التسوية اليدوية: سلفة / خصم / زيادة مستحقات (بلا صندوق) =====
export function openAdjust({ commitment: c, onSaved }) {
  const bal = Number(c.credit_balance || 0);
  const cur = c.currency_code === 'IQD' ? 'د.ع' : '$';
  const debt = isDebt(c);
  let mode = 'salaf';
  let amt = 0;
  const balLabel = (v) => (v < 0 ? `<span class="text-xs font-normal text-orange-600 mr-1">${debt ? ' (دين عليه)' : ' (متبقّي عليك له)'}</span>`
    : v > 0 ? `<span class="text-xs font-normal text-green-600 mr-1">${debt ? ' (زايد إله)' : ' (سلفة بذمته)'}</span>` : '');
  const modeBtn = (k, label, sub, on, color) => `<button type="button" data-mode="${k}" class="rounded-lg border-2 px-2 py-2 text-center transition-colors ${on ? `border-${color}-500 bg-${color}-50` : 'border-gray-200 bg-white hover:border-gray-300'}">
    <div class="font-bold text-${color}-700">${label}</div><div class="text-xs text-gray-500">${sub}</div></button>`;
  const m = twModal({ title: `تسوية يدوية — ${commitmentLabel(c)}`, size: 'sm', body: '<div data-b></div>' });
  const draw = () => {
    const signed = mode === 'ziyada' ? -amt : amt;
    const after = bal + (amt > 0 ? signed : 0);
    m.el.querySelector('[data-b]').innerHTML = `<div class="space-y-4">
      <div class="bg-gray-50 border border-gray-200 rounded-lg p-3 flex items-center justify-between text-sm"><span class="text-gray-600">الرصيد الحالي:</span>
        <span class="font-bold ${bal < 0 ? 'text-orange-700' : bal > 0 ? 'text-green-700' : 'text-gray-800'}">${fmtN(bal)} ${cur}${balLabel(bal)}</span></div>
      <div class="grid grid-cols-3 gap-2">${modeBtn('salaf', 'سلفة', 'أخذ فلوس مقدّماً — ينقص المتبقّي', mode === 'salaf', 'green')}${modeBtn('khasm', 'خصم', 'عقوبة من راتبه — ينقص المتبقّي', mode === 'khasm', 'orange')}${modeBtn('ziyada', 'زيادة مستحقات', 'مكافأة / تصحيح — يزيد المتبقّي', mode === 'ziyada', 'blue')}</div>
      <div class="w-full"><label class="${labelCls}">المبلغ</label><input type="text" inputmode="numeric" data-amt value="${amt ? fmtN(amt) : ''}" placeholder="0" autofocus class="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:border-transparent border-gray-300 focus:ring-primary-500"></div>
      <div class="w-full"><label class="${labelCls}">ملاحظة (اختياري)</label><input type="text" data-note placeholder="${mode === 'salaf' ? 'سلفة (تسوية يدوية)' : mode === 'khasm' ? 'خصم (عقوبة)' : 'زيادة مستحقات'}" class="w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:border-transparent border-gray-300 focus:ring-primary-500"></div>
      <div data-after>${amt > 0 ? `<div class="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-center justify-between text-sm"><span class="text-blue-800">الرصيد بعد التسوية:</span>
        <span class="font-bold ${after < 0 ? 'text-orange-700' : after > 0 ? 'text-green-700' : 'text-gray-800'}">${fmtN(after)} ${cur}${balLabel(after)}${after === 0 ? '<span class="text-xs font-normal text-gray-500 mr-1"> (مسدّد بالكامل)</span>' : ''}</span></div>` : ''}</div>
      <div class="text-xs text-gray-400">ℹ️ لا يتأثر أي صندوق نقدي — تسجيل دفتري على ذمّة الالتزام فقط.</div>
      <div class="flex items-center justify-end gap-3 pt-1">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}
        ${btn('primary', 'md', mode === 'salaf' ? 'تسجيل سلفة' : mode === 'khasm' ? 'تسجيل خصم' : 'تسجيل زيادة', `data-go ${amt > 0 ? '' : 'disabled'}`, mode === 'salaf' ? 'bg-green-600 hover:bg-green-700' : mode === 'khasm' ? 'bg-orange-600 hover:bg-orange-700' : 'bg-blue-600 hover:bg-blue-700')}</div></div>`;
    const inp = m.el.querySelector('[data-amt]');
    bindGrouped(inp, (v) => {
      amt = Math.abs(v);
      const go = m.el.querySelector('[data-go]');
      go.disabled = !(amt > 0);
      const s = mode === 'ziyada' ? -amt : amt;
      const af = bal + (amt > 0 ? s : 0);
      m.el.querySelector('[data-after]').innerHTML = amt > 0 ? `<div class="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-center justify-between text-sm"><span class="text-blue-800">الرصيد بعد التسوية:</span>
        <span class="font-bold ${af < 0 ? 'text-orange-700' : af > 0 ? 'text-green-700' : 'text-gray-800'}">${fmtN(af)} ${cur}${balLabel(af)}${af === 0 ? '<span class="text-xs font-normal text-gray-500 mr-1"> (مسدّد بالكامل)</span>' : ''}</span></div>` : '';
    });
    m.el.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; draw(); }));
    m.el.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.el.querySelector('[data-go]').addEventListener('click', async () => {
      if (!(amt > 0)) { toast('أدخل مبلغاً موجباً صحيحاً', 'err'); return; }
      const signedAmt = mode === 'ziyada' ? -amt : amt;
      const label = debt ? (mode === 'ziyada' ? 'زيادة دين' : 'تسديد دين') : (mode === 'salaf' ? 'سلفة' : mode === 'khasm' ? 'خصم (عقوبة)' : 'زيادة مستحقات');
      const note = m.el.querySelector('[data-note]').value.trim() || `${label} (تسوية يدوية)`;
      const go = m.el.querySelector('[data-go]');
      busy(go, true);
      try {
        await api.post(`/api/commitments/${c.id}/adjust`, { amount: signedAmt, note });
        toast('تمت التسوية', 'ok'); m.close(); onSaved();
      } catch (_) { busy(go, false); }
    });
  };
  draw();
}
