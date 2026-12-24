// © 2026 Lava Tools — MIT License (see LICENSE)
// التقارير: المبيعات والأرباح، المدينون، المبيعات اليومية، الأكثر ربحاً، الأسرع بيعاً، تنبيهات المخزون
import { api, qs } from '../api.js';
import {
  esc, fmt, fmtDec, table, today, daysAgo,
} from '../ui.js';

const RANGES = [['today', 'اليوم', 0], ['yesterday', 'أمس', 1], ['3', '3 أيام', 2], ['7', 'أسبوع', 6], ['30', 'شهر', 29], ['365', 'سنة', 364], ['all', 'الكل', null]];
const CATS = {
  RENT: 'إيجار', WORKERS: 'عمال', ADS: 'إعلان', TRANSPORT: 'نقليات', REMITTANCE: 'حوالة', COMMITMENT: 'التزامات', OTHER: 'أخرى',
};
let S = null;

export async function render(el, ctx) {
  S = { el, ctx, range: sessionStorage.getItem('rep_range') || 'today' };
  el.innerHTML = `<div class="page-head"><h1>التقارير</h1><div class="toolbar"><div class="seg" style="flex-wrap:wrap" data-ranges>${RANGES.map(([k, l]) => `<button data-r="${k}">${l}</button>`).join('')}</div>
      <input type="date" class="inp sm" style="width:9.5rem" data-from><input type="date" class="inp sm" style="width:9.5rem" data-to></div></div>
    <div class="stats" data-stats></div>
    <div class="fgrid" style="grid-template-columns:repeat(auto-fit,minmax(min(28rem,100%),1fr));gap:1rem">
      <div class="box"><div class="box-h"><h3>المدينون</h3><b class="neg" data-debtsum></b></div><div style="max-height:26rem;overflow:auto" data-debtors></div></div>
      <div class="box"><div class="box-h"><h3>المبيعات اليومية</h3></div><div style="max-height:26rem;overflow:auto" data-daily></div></div>
      <div class="box"><div class="box-h"><h3>المواد الأكثر ربحاً</h3></div><div data-profit></div></div>
      <div class="box"><div class="box-h"><h3>الأسرع بيعاً</h3></div><div data-fast></div></div>
      <div class="box"><div class="box-h"><h3>تنبيهات المخزون</h3></div><div data-alerts></div></div>
    </div>`;
  el.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => { S.range = b.dataset.r; sessionStorage.setItem('rep_range', S.range); S.custom = null; load(); }));
  const custom = () => { const f = el.querySelector('[data-from]').value; const t = el.querySelector('[data-to]').value; if (f && t) { S.custom = { from: f, to: t }; load(); } };
  el.querySelector('[data-from]').addEventListener('change', custom);
  el.querySelector('[data-to]').addEventListener('change', custom);
  el.querySelector('[data-debtors]').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-cid]');
    if (tr && ctx.can('pos')) ctx.navigate(`pos/${tr.dataset.cid}`);
  });
  load();
  fixed();
}

function rangeDates() {
  if (S.custom) return S.custom;
  const r = RANGES.find((x) => x[0] === S.range);
  if (!r || r[2] === null) return { from: '', to: '' };
  if (S.range === 'yesterday') return { from: daysAgo(1), to: daysAgo(1) };
  return { from: daysAgo(r[2]), to: today() };
}

// الذمتان منفصلتان: الدولار يظهر فقط إن وُجد
const usd = (v) => `${fmtDec(v)}$`;
const twoDebts = (iqd, dollars, sep = ' · ') => [iqd > 0 || !(dollars > 0) ? fmt(Math.max(0, iqd)) : '', dollars > 0 ? usd(dollars) : ''].filter(Boolean).join(sep);

// الصفحة ما زالت مفتوحة (قد يغادرها المستخدم قبل اكتمال التحميل)
const alive = () => S.el.querySelector('[data-debtors]');
const day = (v) => esc(String(v || '').slice(0, 10));

async function load() {
  S.el.querySelectorAll('[data-r]').forEach((b) => b.classList.toggle('on', !S.custom && b.dataset.r === S.range));
  const rg = rangeDates();
  const req = (S.req = (S.req || 0) + 1);
  const [s, byProfit, byQty, daily] = await Promise.all([
    api.get(`/api/reports/summary${qs(rg)}`),
    api.get(`/api/reports/products${qs({ ...rg, sort: 'profit' })}`),
    api.get(`/api/reports/products${qs({ ...rg, sort: 'qty' })}`),
    api.get(`/api/reports/daily${qs(rg)}`),
  ]);
  if (req !== S.req || !alive()) return;
  const cost = s.gross_profit !== undefined;
  const st = (label, val, cls = '', sub = '') => `<div class="stat ${cls}"><small>${label}</small><b>${val}</b>${sub ? `<div class="small muted">${sub}</div>` : ''}</div>`;
  S.el.querySelector('[data-stats]').innerHTML = [
    st('المبيعات', fmt(s.sales), 'blue', `${fmt(s.invoices)} فاتورة${s.sales_usd ? ` · منها ${usd(s.sales_usd)} بالدولار` : ''}`),
    st('نقدي', fmt(s.cash_sales), 'green'),
    st('آجل', fmt(s.credit_sales), 'amber'),
    st('المقبوض من الزبائن', fmt(s.collected), 'green', 'نقدي وتسديد ديون'),
    st('ديون الزبائن الآن', twoDebts(s.debt_total, s.debt_total_usd), 'red', `${fmt(s.debt_count)} مدين`),
    ...(cost ? [
      st('كلفة المبيعات', fmt(s.cost)),
      st('ربح المبيعات', fmt(s.gross_profit), s.gross_profit < 0 ? 'red' : 'green'),
      st('المصاريف', fmt(s.expenses), 'amber', (s.expenses_by_category || []).map((c) => `${CATS[c.category] || esc(c.category)}: ${fmt(c.total)}`).join(' · ')),
      ...(s.waived ? [st('السماحات', fmt(s.waived), 'amber')] : []),
      st('صافي الربح', fmt(s.net_profit), s.net_profit < 0 ? 'red' : 'green', s.waived ? 'الربح − المصاريف − السماحات' : 'الربح − المصاريف'),
      ...(s.stock_adjust_loss ? [st(s.stock_adjust_loss > 0 ? 'نقص الجرد' : 'زيادة الجرد', fmt(Math.abs(s.stock_adjust_loss)), s.stock_adjust_loss > 0 ? 'red' : 'green', 'غير داخل بصافي الربح')] : []),
      ...(s.loss_sales ? [st('بيع بأقل من الكلفة', fmt(s.loss_sales), 'red')] : []),
    ] : []),
  ].join('');
  const name = { label: 'المادة', render: (r) => `${esc(r.name)} <span class="small muted">${esc(r.sku)}</span>` };
  S.el.querySelector('[data-daily]').innerHTML = table([
    { label: 'اليوم', render: (r) => day(r.d) }, { label: 'الفواتير', cls: 'n', render: (r) => fmt(r.invoices) }, { label: 'المبيعات', cls: 'n', render: (r) => `<b>${fmt(r.sales)}</b>` },
    { label: 'منها آجل', cls: 'n', render: (r) => fmt(r.credit_sales) },
    ...(cost ? [{ label: 'الربح', cls: 'n', render: (r) => `<span class="${r.profit < 0 ? 'neg' : 'pos'}">${fmt(r.profit)}</span>` }] : []),
  ], daily.rows, { empty: 'لا توجد مبيعات بهذه الفترة' });
  S.el.querySelector('[data-profit]').innerHTML = table([
    name, { label: 'كراتين', cls: 'n', render: (r) => fmtDec(r.cartons) },
    { label: 'المبيعات', cls: 'n', render: (r) => fmt(r.sales) }, ...(cost ? [{ label: 'الربح', cls: 'n', render: (r) => `<b class="${r.profit < 0 ? 'neg' : 'pos'}">${fmt(r.profit)}</b>` }] : []),
  ], cost ? byProfit.rows : [], { empty: cost ? 'لا توجد مبيعات بهذه الفترة' : 'لا تملك صلاحية رؤية الأرباح' });
  S.el.querySelector('[data-fast]').innerHTML = table([
    name, { label: 'كراتين', cls: 'n', render: (r) => fmtDec(r.cartons) },
    { label: 'باليوم', cls: 'n', render: (r) => fmtDec(r.per_day) }, { label: 'الرصيد', cls: 'n', render: (r) => `<span class="${r.stock_cartons < 0 ? 'neg' : ''}">${fmt(r.stock_cartons)}</span>` },
    { label: 'ينفد خلال', cls: 'n', render: (r) => (r.days_left ? `${r.days_left} يوم` : (r.stock_cartons <= 0 ? '<span class="neg">نفد</span>' : '')) },
  ], byQty.rows, { empty: 'لا توجد مبيعات بهذه الفترة' });
}

// ما لا يتبع الفترة: المدينون وتنبيهات المخزون
async function fixed() {
  const [d, a] = await Promise.all([api.get('/api/reports/debtors'), api.get('/api/reports/stock-alerts')]);
  if (!alive()) return;
  S.el.querySelector('[data-debtsum]').textContent = d.rows.length ? [d.total ? `${fmt(d.total)} د.ع` : '', d.total_usd ? usd(d.total_usd) : ''].filter(Boolean).join(' · ') : '';
  S.el.querySelector('[data-debtors]').innerHTML = table([
    { label: 'الزبون', render: (r) => `<b>${esc(r.name || '—')}</b><div class="small muted num">${esc(r.phone || '')}</div>` },
    { label: 'الدين', cls: 'n', render: (r) => `<b class="neg">${twoDebts(r.balance_iqd, r.balance_usd, '<br>')}</b>` },
    { label: 'التأخير', cls: 'n', render: (r) => (r.credit && r.credit.late_days ? `<b class="neg">${r.credit.late_days} يوم</b>` : '—') },
    { label: 'آخر فاتورة', render: (r) => `<span class="small">${day(r.last_order_at) || '—'}</span>` },
    { label: 'آخر تسديد', render: (r) => `<span class="small">${day(r.last_payment_at) || '—'}</span>` },
  ], d.rows, { rowAttr: (r) => `data-cid="${r.id}" class="click"`, empty: 'لا يوجد مدينون ✓' });
  const name = { label: 'المادة', render: (r) => `${esc(r.name)} <span class="small muted">${esc(r.sku)}</span>` };
  S.el.querySelector('[data-alerts]').innerHTML = `<div class="box-b"><b class="small">راكد (بلا حركة ${a.slow_days} يوم)</b></div>${table([
    name, { label: 'الرصيد', cls: 'n', key: 'cartons' }, { label: 'آخر حركة', render: (r) => day(r.last_at) }], a.slow, { empty: 'لا يوجد راكد' })}
    <div class="box-b"><b class="small">رصيد قليل (أقل من 5 كراتين)</b></div>${table([name,
    { label: 'الرصيد', cls: 'n', render: (r) => `<span class="${r.cartons < 0 ? 'neg' : ''}">${r.cartons}</span>` }], a.low, { empty: 'لا يوجد' })}`;
}
