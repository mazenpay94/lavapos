// © 2026 Lava Tools — MIT License (see LICENSE)
// المالية: حركات الصندوق، الصناديق، الالتزامات، السجلات
import { api, qs } from '../api.js';
import { esc } from '../ui.js';
import { btn, busy } from '../tw.js';
import { suppliersBrief } from '../common.js';
import {
  ic, fmtAmount, fmtN, fmtDT, card, badge, tabs, spinner, typeInfo, todayStr, mainBox,
} from '../finance/kit.js';
import {
  openDeposit, openWithdraw, openExpense, openTransfer, openExchange, openAccount, openMovement, openMovementAudit, deleteMovement,
  openSupplierPayment,
} from '../finance/modals.js';
import { renderCommitments } from '../finance/commitments.js';
import { renderRecords } from '../finance/records.js';

let S = null;

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const weekStart = () => { const d = new Date(); d.setDate(d.getDate() - (d.getDay() === 6 ? 0 : d.getDay() + 1)); return iso(d); };
const monthStart = () => { const d = new Date(); d.setDate(1); return iso(d); };
const yearStart = () => `${new Date().getFullYear()}-01-01`;

export async function render(el, ctx) {
  const isAdmin = ctx.can('admin');
  const keep = S && S.el === el ? S : null;
  S = keep || {
    el,
    ctx,
    tab: sessionStorage.getItem('fin_tab2') || '',
    f: {
      box: '', type: '', currency: '', category: '', search: '', from: todayStr(), to: todayStr(),
    },
    page: 1,
    accounts: [],
    revealed: new Set(),
    transferFrom: null,
    transferTo: null,
    overdue: 0,
  };
  S.el = el; S.ctx = ctx; S.isAdmin = isAdmin;
  const can = ctx.can;
  S.tabsList = [
    ...(can('finance') ? [{ id: 'movements', label: 'حركات الصندوق' }, { id: 'accounts', label: 'الصناديق' }] : []),
    ...(can('commitments') ? [{ id: 'commitments', label: 'التزامات' }] : []),
    ...(can('finance') || can('capital') ? [{ id: 'records', label: 'سجلات' }] : []),
  ];
  if (!S.tabsList.some((t) => t.id === S.tab)) S.tab = S.tabsList[0] ? S.tabsList[0].id : '';
  el.innerHTML = `<div class="space-y-6">
    <div class="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
      <h1 class="text-lg md:text-2xl font-bold text-gray-900">المالية</h1>
      <div class="flex items-center gap-2 flex-wrap w-full md:w-auto">
        ${can('finance.cash') ? `${btn('secondary', 'sm', `${ic('arrow-down-circle', 'w-4 h-4 text-green-600')}إيداع`, 'data-op="deposit"')}${btn('secondary', 'sm', `${ic('arrow-up-circle', 'w-4 h-4 text-red-600')}سحب`, 'data-op="withdraw"')}` : ''}
        ${can('finance') ? `${btn('secondary', 'sm', `${ic('receipt', 'w-4 h-4 text-orange-600')}مصروف`, 'data-op="expense"')}
          ${btn('secondary', 'sm', `${ic('credit-card', 'w-4 h-4 text-blue-600')}تسديد تاجر`, 'data-op="supplier"')}
          ${btn('secondary', 'sm', '💱 صرف عملات', 'data-op="exchange"')}
          ${btn('primary', 'sm', `${ic('arrow-left-right')}تحويل`, 'data-op="transfer"')}` : ''}
      </div>
    </div>
    <div data-tabs></div>
    <div data-body></div>
  </div>`;
  el.querySelectorAll('[data-op]').forEach((b) => b.addEventListener('click', () => headerOp(b.dataset.op)));
  await loadAccounts();
  drawTabs();
  show();
  refreshBadges();
}

async function loadAccounts() {
  try { S.accounts = (await api.get('/api/finance/boxes')).rows; } catch (_) { S.accounts = []; }
  if (!S.f.box && S.ctx.can('finance')) {
    const m = mainBox(S.accounts.filter((a) => S.isAdmin || !a.is_private));
    if (m) S.f.box = String(m.id);
  }
}

function drawTabs() {
  const box = S.el.querySelector('[data-tabs]');
  if (!box) return;
  const list = S.tabsList.map((t) => (t.id === 'commitments' ? { ...t, label: `التزامات ${S.overdue > 0 ? `(${S.overdue})` : ''}` } : t));
  box.innerHTML = tabs(list, S.tab);
  box.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; sessionStorage.setItem('fin_tab2', S.tab); drawTabs(); show(); }));
}

// عدد الالتزامات المستحقة بالتبويبات
async function refreshBadges() {
  if (S.ctx.can('commitments')) {
    try {
      const rows = (await api.get('/api/commitments', { quiet: true })).rows;
      const t = todayStr();
      const tops = rows.filter((c) => c.is_active && !(c.parent_id && rows.some((p) => p.id === c.parent_id)));
      S.overdue = tops.filter((c) => {
        const kids = rows.filter((k) => k.parent_id === c.id && k.is_active && k.currency_code === c.currency_code);
        const counted = [c, ...kids];
        const bal = (x) => { const b = Number(x.credit_balance) || 0; return x.parent_id && String(x.title || '').trim().startsWith('دين') ? -b : b; };
        const due = counted.reduce((s, x) => s + (x.next_due_date && x.next_due_date <= t ? bal(x) : Math.max(bal(x), 0)), 0);
        return due < 0;
      }).length;
    } catch (_) { /* */ }
  }
  drawTabs();
}

// بعد أي عملية مالية: الأرصدة + التاب الحالي
async function refreshAll() {
  await loadAccounts();
  show();
  refreshBadges();
}

function headerOp(op) {
  const accounts = S.accounts.filter((a) => a.active && (S.isAdmin || !a.is_private));
  const def = S.f.box ? Number(S.f.box) : null;
  if (op === 'deposit') openDeposit({ accounts, defaultId: def, onSaved: refreshAll });
  else if (op === 'withdraw') openWithdraw({ accounts, defaultId: def, onSaved: refreshAll });
  else if (op === 'expense') openExpense({ accounts, defaultId: def, onSaved: refreshAll });
  else if (op === 'exchange') {
    openExchange({
      accounts: S.accounts, isAdmin: S.isAdmin, defaultId: def, rate: S.ctx.state.settings && S.ctx.state.settings.usd_rate, onSaved: refreshAll,
    });
  } else if (op === 'transfer') {
    openTransfer({
      accounts: S.accounts, isAdmin: S.isAdmin, defaultId: def, onSaved: refreshAll, onSelection: highlightTransfer,
    });
  } else if (op === 'supplier') {
    suppliersBrief(true).then((sups) => openSupplierPayment({ accounts, suppliers: sups, onSaved: refreshAll }));
  }
}

// تلوين بطاقتَي الصندوقين أثناء نافذة التحويل (المصدر فضي / الهدف أزرق)
function highlightTransfer(from, to) {
  S.transferFrom = from; S.transferTo = to;
  S.el.querySelectorAll('[data-acc-card]').forEach((c) => {
    const id = Number(c.dataset.accCard);
    c.classList.remove('bg-slate-100', 'border-slate-400', 'ring-4', 'ring-slate-300', 'bg-primary-50', 'border-primary-400', 'ring-primary-300');
    if (from && id === Number(from)) c.classList.add('bg-slate-100', 'border-slate-400', 'ring-4', 'ring-slate-300');
    else if (to && id === Number(to)) c.classList.add('bg-primary-50', 'border-primary-400', 'ring-4', 'ring-primary-300');
  });
}

function show() {
  const body = S.el.querySelector('[data-body]');
  if (!body) return;
  if (S.tab === 'movements') movementsTab(body);
  else if (S.tab === 'accounts') accountsTab(body);
  else if (S.tab === 'commitments') {
    renderCommitments(body, {
      accounts: S.accounts, isAdmin: S.isAdmin, onCash: () => { loadAccounts(); refreshBadges(); },
    });
  } else if (S.tab === 'records') {
    renderRecords(body, {
      can: S.ctx.can, isAdmin: S.isAdmin, onCash: () => { loadAccounts(); },
    });
  } else body.innerHTML = '';
}

// ===== حركات الصندوق =====
async function movementsTab(body) {
  const f = S.f;
  const visible = S.accounts.filter((a) => S.isAdmin || !a.is_private);
  const bc = (on) => `px-2 py-1 text-xs rounded-lg border ${on ? 'bg-blue-500 text-white border-blue-500' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`;
  const t = todayStr();
  body.innerHTML = `<div class="space-y-4">
    <div class="grid grid-cols-2 md:flex md:flex-row gap-3" data-sum>
      <div class="flex-1 bg-purple-50 border-2 border-purple-200 rounded-lg p-3"><div class="text-center"><p class="text-xs text-purple-600 mb-1">💰 الصندوق</p>
        <select data-f="box" class="w-full px-2 py-1 text-sm font-bold border border-purple-300 rounded-lg bg-white text-purple-800"><option value="">كل الصناديق</option>
          ${visible.map((a) => `<option value="${a.id}" ${String(a.id) === f.box ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div></div>
      <div class="flex-1 bg-gray-50 rounded-lg p-3"><div class="text-center"><p class="text-xs text-gray-600 mb-1">📂 رصيد افتتاحي</p><div data-open><p class="text-xs text-gray-400">…</p></div></div></div>
      <div class="flex-1 bg-green-50 rounded-lg p-3"><div class="text-center"><p class="text-xs text-green-600 mb-1">⬇️ الدخول</p><div data-in></div></div></div>
      <div class="flex-1 bg-red-50 rounded-lg p-3"><div class="text-center"><p class="text-xs text-red-600 mb-1">⬆️ الخروج</p><div data-out></div></div></div>
      <div class="col-span-2 md:col-span-1 flex-1 bg-blue-50 border-2 border-blue-200 rounded-lg p-3"><div class="text-center"><p class="text-xs text-blue-600 mb-1">📊 رصيد ختامي</p><div data-close></div></div></div>
    </div>
    ${card(`<div class="flex items-center gap-1.5 md:gap-2 flex-wrap overflow-x-auto scrollbar-hide">${ic('filter', 'w-4 h-4 text-gray-400')}
      <select data-f="type" class="px-2 py-1 text-sm border border-gray-300 rounded-lg w-28"><option value="">كل الأنواع</option>
        ${[['DEPOSIT', 'إيداع'], ['WITHDRAW', 'سحب'], ['SALE_RECEIPT', 'قبض'], ['REFUND', 'فرق فاتورة'], ['EXPENSE', 'مصروف'], ['SUPPLIER_PAYMENT', 'تسديد تاجر'], ['ADVANCE_PAYMENT', 'عربون'], ['TRANSFER', 'تحويل صندوق'], ['CURRENCY_EXCHANGE', 'صرف عملات']]
    .map(([k, l]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select data-f="currency" class="px-2 py-1 text-sm border border-gray-300 rounded-lg w-28"><option value="">كل العملات</option><option value="IQD" ${f.currency === 'IQD' ? 'selected' : ''}>🇮🇶 دينار</option><option value="USD" ${f.currency === 'USD' ? 'selected' : ''}>🇺🇸 دولار</option></select>
      ${f.type === 'EXPENSE' ? `<select data-f="category" class="px-2 py-1 text-sm border border-orange-300 bg-orange-50 rounded-lg w-32"><option value="">كل الأنواع</option>
        ${[['RENT', '🏠 إيجار'], ['WORKERS', '👷 عمال'], ['ADS', '📢 إعلان'], ['TRANSPORT', '🚚 نقليات'], ['REMITTANCE', '💸 حوالة'], ['COMMITMENT', '📋 التزامات'], ['OTHER', '📦 أخرى']].map(([k, l]) => `<option value="${k}" ${f.category === k ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
      <input type="text" data-search value="${esc(f.search)}" placeholder="🔍 ملاحظة، رقم حركة، كود..." class="px-2 py-1 text-sm border border-gray-300 rounded-lg w-44">
      <input type="date" data-f="from" value="${esc(f.from)}" class="px-2 py-1 text-sm border border-gray-300 rounded-lg w-32">
      <input type="date" data-f="to" value="${esc(f.to)}" class="px-2 py-1 text-sm border border-gray-300 rounded-lg w-32">
      <button type="button" data-q="today" class="${bc(f.from === t && f.to === t)}">اليوم</button>
      <button type="button" data-q="week" class="${bc(f.from === weekStart() && f.to === t)}">الأسبوع</button>
      <button type="button" data-q="month" class="${bc(f.from === monthStart() && f.to === t)}">الشهر</button>
      <button type="button" data-q="year" class="${bc(f.from === yearStart() && f.to === t)}">السنة</button>
      <span class="text-xs text-gray-500" data-count></span><span class="inline-flex items-center gap-1 text-xs text-gray-400" data-refreshing>${ic('refresh-cw', 'w-3 h-3 animate-spin')}تحديث…</span>
      <div data-pages></div></div>`, 'p-3')}
    ${card(`<div class="overflow-x-auto"><table class="w-full min-w-[600px] border-collapse [&_th]:border [&_th]:border-gray-200 [&_td]:border [&_td]:border-gray-200">
      <thead class="bg-gray-50 border-b"><tr>${['التاريخ والوقت', 'النوع', 'الصندوق', 'المبلغ', 'الملاحظة', 'المرجع', 'الموظف', 'التعديل'].map((x) => `<th class="px-4 py-3 text-right text-sm font-medium text-gray-600">${x}</th>`).join('')}
        <th class="px-4 py-3 text-center text-sm font-medium text-gray-600">إجراءات</th></tr></thead>
      <tbody class="divide-y divide-gray-200" data-rows><tr><td colspan="9" class="px-4 py-8 text-center text-gray-500"><span class="inline-flex items-center gap-2 text-gray-400">${spinner('sm')}جاري التحميل…</span></td></tr></tbody></table></div>`, '', 'none')}
  </div>`;
  const reload = () => { S.page = 1; movementsTab(body); };
  body.querySelectorAll('[data-f]').forEach((i) => i.addEventListener('change', () => { S.f[i.dataset.f] = i.value; if (i.dataset.f === 'type' && i.value !== 'EXPENSE') S.f.category = ''; reload(); }));
  let tmr = null;
  body.querySelector('[data-search]').addEventListener('input', (e) => { clearTimeout(tmr); tmr = setTimeout(() => { S.f.search = e.target.value.trim(); S.page = 1; loadMovements(body); }, 400); });
  body.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    const q = b.dataset.q;
    S.f.to = todayStr();
    S.f.from = q === 'today' ? todayStr() : q === 'week' ? weekStart() : q === 'month' ? monthStart() : yearStart();
    reload();
  }));
  loadMovements(body);
}

async function loadMovements(body) {
  const f = S.f;
  const req = (S.movReq = (S.movReq || 0) + 1);
  body.querySelector('[data-refreshing]')?.classList.remove('hidden');
  let d;
  try {
    d = await api.get(`/api/finance/movements${qs({
      box_id: f.box, type: f.type, currency: f.currency, category: f.category, from: f.from, to: f.to, search: f.search, limit: 50, offset: (S.page - 1) * 50,
    })}`);
  } catch (_) { return; }
  if (req !== S.movReq || !body.isConnected) return;
  body.querySelector('[data-refreshing]')?.classList.add('hidden');
  const cur = f.currency;
  const both = (iqd, usd, sign, color, showUsd) => `${!cur || cur === 'IQD' ? `<p class="text-base font-bold ${color}">${sign}${fmtAmount(iqd, 'IQD')}</p>` : ''}
    ${(!cur || cur === 'USD') && (showUsd || cur === 'USD') ? `<p class="font-bold ${color} ${cur === 'USD' ? 'text-base' : 'text-xs'}">${sign}${fmtAmount(usd, 'USD')}</p>` : ''}`;
  body.querySelector('[data-open]').innerHTML = f.box && f.from ? both(d.opening_balance_iqd, d.opening_balance_usd, '', 'text-gray-700', d.opening_balance_usd !== 0) : '<p class="text-xs text-gray-400">اختر صندوق وتاريخ</p>';
  body.querySelector('[data-in]').innerHTML = both(d.total_in_iqd, d.total_in_usd, '+', 'text-green-700', d.total_in_usd > 0);
  body.querySelector('[data-out]').innerHTML = both(d.total_out_iqd, d.total_out_usd, '-', 'text-red-700', d.total_out_usd > 0);
  body.querySelector('[data-close]').innerHTML = f.box && f.from
    ? both(d.opening_balance_iqd + d.total_in_iqd - d.total_out_iqd, Math.round((d.opening_balance_usd + d.total_in_usd - d.total_out_usd) * 100) / 100, '', 'text-blue-700', true)
    : both(d.total_in_iqd - d.total_out_iqd, Math.round((d.total_in_usd - d.total_out_usd) * 100) / 100, '', 'text-blue-700', d.total_in_usd > 0 || d.total_out_usd > 0);
  body.querySelector('[data-count]').textContent = `(${d.total_count} حركة)`;
  const pages = Math.ceil(d.total_count / 50);
  body.querySelector('[data-pages]').innerHTML = d.total_count > 50 ? `<div class="flex items-center gap-2 mt-1">
      <button type="button" data-pp="-1" ${S.page === 1 ? 'disabled' : ''} class="px-2 py-0.5 text-xs bg-gray-100 hover:bg-gray-200 rounded disabled:opacity-40">◀ السابق</button>
      <span class="text-xs text-gray-600">صفحة ${S.page} / ${pages}</span>
      <button type="button" data-pp="1" ${S.page >= pages ? 'disabled' : ''} class="px-2 py-0.5 text-xs bg-gray-100 hover:bg-gray-200 rounded disabled:opacity-40">التالي ▶</button></div>` : '';
  body.querySelectorAll('[data-pp]').forEach((b) => b.addEventListener('click', () => { S.page = Math.min(pages, Math.max(1, S.page + Number(b.dataset.pp))); loadMovements(body); }));
  const rows = d.rows;
  const tb = body.querySelector('[data-rows]');
  tb.innerHTML = rows.length ? rows.map((m, i) => {
    const t = typeInfo(m.record_type);
    return `<tr class="hover:bg-gray-50">
      <td class="px-4 py-3 text-sm text-gray-600"><div class="flex items-center gap-2">${ic('calendar', 'w-4 h-4 text-gray-400')}${esc(fmtDT(m.created_at))}</div><div class="text-[11px] text-gray-400 mt-0.5">#${m.id}</div></td>
      <td class="px-4 py-3"><span class="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${t.color}">${esc(t.label)}</span></td>
      <td class="px-4 py-3 text-sm text-gray-900">${esc(m.cash_account_name || '')}</td>
      <td class="px-4 py-3"><span class="font-bold ${m.direction === 'IN' ? 'text-green-600' : 'text-red-600'}">${m.direction === 'IN' ? '+' : '-'}${fmtAmount(m.amount, m.currency_code)}</span></td>
      <td class="px-4 py-3 text-sm text-gray-600 max-w-xs truncate" title="${esc(m.note || '')}">${esc(m.note || '-')}</td>
      <td class="px-4 py-3 text-sm text-gray-600">${m.supplier_name ? `<span class="text-blue-600">${esc(m.supplier_name)}</span>` : ''}${m.party ? `<span class="text-purple-600">${m.supplier_name ? ' ' : ''}${esc(m.party)}</span>` : ''}${!m.supplier_name && !m.party ? '-' : ''}</td>
      <td class="px-4 py-3 text-sm text-gray-600"><div class="flex items-center gap-1">${ic('user', 'w-4 h-4 text-gray-400')}${esc(m.created_by_name || '-')}</div></td>
      <td class="px-4 py-3 text-sm">${m.updated_at ? `<button type="button" data-audit="${m.id}" class="text-xs hover:bg-orange-100 rounded p-1 transition-colors cursor-pointer" title="انقر لعرض سجل التعديلات">
          <div class="text-orange-600 font-medium">✏️ معدّل</div><div class="text-gray-500">${esc(new Date(String(m.updated_at).replace(' ', 'T')).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }))}</div>
          ${m.updated_by_name ? `<div class="text-gray-400">${esc(m.updated_by_name)}</div>` : ''}</button>` : '<span class="text-gray-300">-</span>'}</td>
      <td class="px-4 py-3 text-center"><div class="flex gap-1 justify-center">${btn('secondary', 'sm', ic('edit-2', 'w-3 h-3'), `data-edit="${i}"`)}${S.isAdmin ? btn('danger', 'sm', ic('trash-2', 'w-3 h-3'), `data-del="${i}"`) : ''}</div></td></tr>`;
  }).join('') : '<tr><td colspan="9" class="px-4 py-8 text-center text-gray-500">لا توجد حركات</td></tr>';
  tb.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openMovement({
    mov: rows[Number(b.dataset.edit)], accounts: S.accounts.filter((a) => a.active), isAdmin: S.isAdmin, onSaved: refreshAll,
  })));
  tb.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    busy(b, true);
    try { await deleteMovement(rows[Number(b.dataset.del)], refreshAll); } finally { busy(b, false); }
  }));
  tb.querySelectorAll('[data-audit]').forEach((b) => b.addEventListener('click', () => openMovementAudit(Number(b.dataset.audit))));
}

// ===== الصناديق =====
function accountsTab(body) {
  const typeLabel = (t) => ({ CASH: 'نقدي', BANK: 'بنك', CARD: 'بطاقة' }[t] || 'آخر');
  const bal = (a, cur) => {
    const k = `${a.id}:${cur}`;
    const v = cur === 'iqd' ? a.balance_iqd : a.balance_usd;
    const hidden = a.is_private && !S.revealed.has(k);
    return `<div class="flex justify-between items-center"><span class="text-gray-500">رصيد ${cur === 'iqd' ? 'IQD' : 'USD'}:</span><div class="flex items-center gap-2">
      ${hidden ? '<span class="font-bold text-gray-400 tracking-widest">••••••</span>' : `<span class="font-bold text-gray-900">${fmtAmount(v || 0, cur === 'iqd' ? 'IQD' : 'USD')}</span>`}
      ${a.is_private ? `<button type="button" data-reveal="${k}" class="text-gray-400 hover:text-gray-700" title="${hidden ? 'إظهار' : 'إخفاء'}">${ic(hidden ? 'eye' : 'eye-off', 'w-4 h-4')}</button>` : ''}</div></div>`;
  };
  const canCash = S.ctx.can('finance.cash');
  body.innerHTML = `<div class="space-y-4">
    ${S.isAdmin ? `<div class="flex justify-end">${btn('primary', 'md', `${ic('plus')}إضافة صندوق`, 'data-add-acc')}</div>` : ''}
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">${S.accounts.map((a) => card(`
      <div class="flex items-center justify-between mb-4"><div class="flex items-center gap-3">
        <div class="p-2 rounded-lg ${a.is_private ? 'bg-purple-100' : 'bg-primary-100'}">${a.is_private ? ic('lock', 'w-6 h-6 text-purple-600') : ic('wallet', 'w-6 h-6 text-primary-600')}</div>
        <div><div class="flex items-center gap-2"><h3 class="font-semibold text-gray-900">${esc(a.name)}</h3>${a.is_private ? '<span class="text-xs text-purple-600 bg-purple-50 px-2 py-0.5 rounded">خاص</span>' : ''}</div>
          ${badge(typeLabel(a.account_type), a.active ? 'success' : 'default', 'sm')}</div></div>
        ${S.isAdmin ? btn('secondary', 'sm', ic('edit-2', 'w-4 h-4'), `data-edit-acc="${a.id}"`) : ''}</div>
      <div class="space-y-2">${a.is_private && !S.isAdmin ? `<div class="text-center py-2 text-sm text-purple-500">${ic('lock', 'w-4 h-4 inline-block ml-1')}صندوق خاص</div>`
    : `${bal(a, 'iqd')}${Number(a.balance_usd || 0) !== 0 ? bal(a, 'usd') : ''}`}</div>
      ${a.active && a.is_private && !S.isAdmin ? `<div class="mt-4 pt-3 border-t border-gray-100">
        ${btn('secondary', 'sm', `${ic('arrow-left-right', 'w-4 h-4 ml-1')}تحويل إليه`, `data-acc-op="transfer-in" data-id="${a.id}"`, 'w-full bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200')}</div>`
    : a.active ? `<div class="mt-4 pt-3 border-t border-gray-100 grid grid-cols-2 gap-2">
        ${canCash ? `${btn('secondary', 'sm', `${ic('arrow-down-circle', 'w-4 h-4 ml-1')}إيداع`, `data-acc-op="deposit" data-id="${a.id}"`, 'bg-green-50 hover:bg-green-100 text-green-700 border-green-200')}
          ${btn('secondary', 'sm', `${ic('arrow-up-circle', 'w-4 h-4 ml-1')}سحب`, `data-acc-op="withdraw" data-id="${a.id}"`, 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200')}` : ''}
        ${btn('secondary', 'sm', `${ic('receipt', 'w-4 h-4 ml-1')}مصاريف`, `data-acc-op="expense" data-id="${a.id}"`, 'bg-orange-50 hover:bg-orange-100 text-orange-700 border-orange-200')}
        ${btn('secondary', 'sm', `${ic('arrow-left-right', 'w-4 h-4 ml-1')}تحويل`, `data-acc-op="transfer" data-id="${a.id}"`, 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200')}</div>`
    : `<div class="mt-3 text-center">${badge('معطل', 'danger', 'sm')}</div>`}`, `transition-all duration-200" data-acc-card="${a.id}`)).join('')}</div></div>`;
  body.querySelector('[data-add-acc]')?.addEventListener('click', () => openAccount({ account: null, onSaved: refreshAll }));
  body.querySelectorAll('[data-edit-acc]').forEach((b) => b.addEventListener('click', () => openAccount({ account: S.accounts.find((a) => a.id === Number(b.dataset.editAcc)), onSaved: refreshAll })));
  body.querySelectorAll('[data-reveal]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.reveal;
    if (S.revealed.has(k)) S.revealed.delete(k); else S.revealed.add(k);
    accountsTab(body);
  }));
  body.querySelectorAll('[data-acc-op]').forEach((b) => b.addEventListener('click', () => {
    const id = Number(b.dataset.id);
    const accounts = S.accounts.filter((a) => a.active && (S.isAdmin || !a.is_private));
    const op = b.dataset.accOp;
    if (op === 'deposit') openDeposit({ accounts, defaultId: id, onSaved: refreshAll });
    else if (op === 'withdraw') openWithdraw({ accounts, defaultId: id, onSaved: refreshAll });
    else if (op === 'expense') openExpense({ accounts, defaultId: id, onSaved: refreshAll });
    else {
      openTransfer({
        accounts: S.accounts, isAdmin: S.isAdmin, defaultId: op === 'transfer-in' ? null : id, toId: op === 'transfer-in' ? id : null, onSaved: refreshAll, onSelection: highlightTransfer,
      });
    }
  }));
}

export { fmtN };
