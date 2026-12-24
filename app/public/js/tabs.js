// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويبات الخطوات القابلة للتعديل: كل زبون، البيع النقدي، وكل فاتورة شراء (جديدة أو تعديل).
// صفحات القائمة الجانبية ليست تبويبات. كل تبويب صفحة مستقلة تبقى كما تركها صاحبها عند الانتقال لغيرها،
// وما لم يُحفظ منها يُكتب على نفس الحاسبة كل ثانية فيرجع بعد تحديث الصفحة أو إغلاق البرنامج. الموبايل بلا تبويبات.
import {
  esc, icon, modal, confirmBox,
} from './ui.js';

const KINDS = {
  cash: { icon: 'shopping-cart', title: 'بيع نقدي', perm: 'pos', home: 'pos' },
  customer: { icon: 'user', title: 'زبون', perm: 'pos', home: 'pos' },
  pnew: { icon: 'shopping-bag', title: 'فاتورة شراء', perm: 'purchases', home: 'purchases' },
  pedit: { icon: 'edit-2', title: 'تعديل فاتورة شراء', perm: 'purchases', home: 'purchases' },
};
const MIN_KEY = 'pos_tabs_min';
const wide = window.matchMedia('(min-width: 901px)');

let H = null; // { grow, uid, can, ctx, version }
let list = [];
let active = null;

export function kindOf(page, parts) {
  if (page === 'pos') return parts[0] === 'cash' ? 'cash' : /^\d+$/.test(parts[0] || '') ? 'customer' : null;
  if (page === 'purchases' && parts[1]) return parts[0] === 'new' ? 'pnew' : parts[0] === 'edit' ? 'pedit' : null;
  return null;
}
const find = (key) => list.find((t) => t.key === key);
export const usable = (key) => !!H && (wide.matches || !!find(key));

// ───── الحفظ على نفس الحاسبة: سجل مستقل لكل تبويب ولكل مستخدم ─────
const prefix = () => `pos_tab:${H.uid}:`;
const asJson = (d) => JSON.stringify(d || null);
function persist(t) {
  if (t.closed) return;
  try { localStorage.setItem(prefix() + t.key, JSON.stringify({ kind: t.kind, title: t.title, seq: t.seq, draft: t.draft || null })); } catch (_) { /* الذاكرة ممتلئة */ }
}
function sync(t) {
  if (!t.page || t.loading || t.failed || t.closed) return;
  const j = asJson(t.page.snapshot());
  if (j === t.last) return;
  const was = !!t.draft;
  t.last = j;
  t.draft = JSON.parse(j);
  persist(t);
  if (was !== !!t.draft) paint();
}
export function flush() { if (H) list.forEach(sync); }

function loadSaved() {
  const out = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k.startsWith(prefix())) {
      try {
        const r = JSON.parse(localStorage.getItem(k));
        const key = k.slice(prefix().length);
        if (KINDS[r.kind] && H.can(KINDS[r.kind].perm)) {
          out.push({
            key, kind: r.kind, title: r.title, seq: Number(r.seq) || 0, draft: r.draft || null, last: asJson(r.draft),
          });
        }
      } catch (_) { /* سجل تالف */ }
    }
  }
  return out.sort((a, b) => a.seq - b.seq);
}

// ───── البداية والنهاية (دخول المستخدم وخروجه) ─────
export function start(host) {
  H = host;
  active = null;
  list = loadSaved();
  H.bar = H.grow.querySelector('[data-tabbar]');
  H.views = H.grow.querySelector('[data-tabviews]');
  H.bar.innerHTML = `<button type="button" class="tb-show" data-tbshow></button><div class="tb-list" role="tablist" data-tblist></div>
    <div class="tb-end"><button type="button" data-tball>إغلاق الكل</button><button type="button" data-tbhide>إخفاء</button></div>`;
  const setMin = (v) => { localStorage.setItem(MIN_KEY, v ? '1' : ''); paint(); };
  H.bar.querySelector('[data-tbshow]').addEventListener('click', () => setMin(false));
  H.bar.querySelector('[data-tbhide]').addEventListener('click', () => setMin(true));
  H.bar.querySelector('[data-tball]').addEventListener('click', closeAll);
  H.bar.querySelector('[data-tblist]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tbk]');
    const t = b && find(b.dataset.tbk);
    if (!t) return;
    if (e.target.closest('[data-tbx]')) ask(t); else H.ctx.navigate(t.key);
  });
  paint();
}
export function stop() { flush(); H = null; list = []; active = null; }

// ───── الشريط ─────
function paint() {
  if (!H) return;
  const n = list.length;
  const min = localStorage.getItem(MIN_KEY) === '1';
  H.grow.classList.toggle('has-tabs', n > 0);
  H.grow.classList.toggle('tabs-min', n > 0 && min);
  H.bar.querySelector('[data-tbshow]').textContent = `إظهار التبويبات (${n})`;
  H.bar.querySelector('[data-tblist]').innerHTML = list.map((t) => `<div class="tb ${t === active ? 'on' : ''}" role="tab" aria-selected="${t === active}" data-tbk="${esc(t.key)}" title="${esc(t.title)}${t.draft ? ' — غير محفوظ' : ''}">
    ${icon(KINDS[t.kind].icon, 'ico-sm')}<span>${esc(t.title)}</span>${t.draft ? '<i class="tb-dot"></i>' : ''}<button type="button" data-tbx aria-label="إغلاق">${icon('x', 'ico-sm')}</button></div>`).join('');
}
function reveal() { H.bar.querySelector('.tb.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }

// ───── الفتح والتنقّل ─────
function add(key, kind, init = null) {
  const t = {
    key, kind, title: KINDS[kind].title, seq: Date.now(), draft: null, last: 'null', init,
  };
  list.push(t);
  persist(t);
  return t;
}
// يرجّع false إن كان الرابط لفاتورة شراء جديدة أُغلق تبويبها
export function open(page, parts) {
  const key = [page, ...parts].join('/');
  let t = find(key);
  if (!t) {
    const kind = kindOf(page, parts);
    if (kind === 'pnew') return false;
    t = add(key, kind);
  }
  if (active && active !== t) conceal(active);
  active = t;
  paint();
  reveal();
  if (t.page && !t.failed) { t.el.hidden = false; if (!t.loading) t.page.show(); } else if (!t.loading) mount(t); else t.el.hidden = false;
  return true;
}
function conceal(t) { sync(t); if (t.el) t.el.hidden = true; }
export function leave() { if (H && active) { conceal(active); active = null; paint(); } }

async function makePage(kind) {
  if (kind === 'cash' || kind === 'customer') return (await import(`./pages/pos.js?v=${H.version}`)).createPos();
  return (await import(`./purchases/tab.js?v=${H.version}`)).createPurchaseTab();
}
function unmount(t) { if (t.el) t.el.remove(); t.el = null; t.page = null; t.loading = false; t.failed = false; }
async function mount(t) {
  unmount(t);
  const el = document.createElement('main');
  el.className = 'main tabview';
  el.innerHTML = '<div class="empty" data-wait>جارِ التحميل…</div>';
  el.hidden = t !== active;
  t.el = el;
  t.loading = true;
  H.views.appendChild(el);
  const live = () => !t.closed && t.el === el;
  const tab = {
    init: t.init,
    draft: t.draft,
    title(s) { if (live() && s && s !== t.title) { t.title = s; persist(t); paint(); if (t === active) reveal(); } },
    saved() { if (live()) sync(t); },
    ask() { if (live()) ask(t); },
    close() { if (live()) remove(t); },
  };
  let ok = false;
  try {
    const page = await makePage(t.kind);
    if (!live()) return;
    t.page = page;
    ok = (await page.render(el, {
      ...H.ctx, parts: t.key.split('/').slice(1), query: {}, tab,
    })) !== false;
  } catch (e) {
    console.error(e);
    el.innerHTML = `<div class="alert red">تعذّر فتح التبويب: ${esc(e.message)}</div>`;
  }
  if (!live()) return;
  t.loading = false;
  t.failed = !ok; // الفتح لم يكتمل: المسودة تبقى، والضغط على التبويب يعيد المحاولة
  if (t.failed) {
    if (el.querySelector('[data-wait]')) el.innerHTML = '<div class="alert red">تعذّر الفتح — اضغط على التبويب لإعادة المحاولة</div>';
    return;
  }
  t.init = null;
  sync(t);
  if (t === active) t.page.shown?.();
}

// فاتورة شراء: جديدة (فارغة أو معبّأة) أو تعديل فاتورة موجودة
export function purchase({ invoiceId = 0, supplierId = '', rows = null } = {}) {
  let key = `purchases/edit/${invoiceId}`;
  if (!invoiceId) {
    flush();
    const blank = rows ? null : list.find((t) => t.kind === 'pnew' && !t.draft && !t.init);
    key = blank ? blank.key : `purchases/new/${Date.now().toString(36)}`;
    if (!blank) add(key, 'pnew', rows ? { supplierId, rows } : null);
  }
  H.ctx.navigate(key);
}

// ───── الإغلاق ─────
function drop(t) {
  t.closed = true;
  localStorage.removeItem(prefix() + t.key);
  unmount(t);
  list = list.filter((x) => x !== t);
}
function remove(...tabs) {
  const home = tabs.includes(active) ? KINDS[active.kind].home : '';
  tabs.forEach(drop);
  if (home) active = null;
  paint();
  if (home) location.replace(`#/${home}`);
}
const countOf = (t) => (t.draft.cart ? t.draft.cart.length : (t.draft.items || []).filter((x) => x.product_id).length);
async function ask(t) {
  sync(t);
  if (t.draft) {
    const n = countOf(t);
    const yes = await confirmBox(`«${t.title}» فيه عمل غير محفوظ${n ? ` (عدد الأصناف ${n})` : ''}.\nإذا أغلقته يضيع.`, { title: 'إغلاق التبويب', okLabel: 'إغلاق دون حفظ', danger: true });
    if (!yes || t.closed) return;
  }
  remove(t);
}
function closeAll() {
  flush();
  const unsaved = list.filter((t) => t.draft);
  if (!unsaved.length) { remove(...list); return; }
  const clean = list.filter((t) => !t.draft);
  modal({
    title: 'إغلاق الكل',
    size: 'sm',
    body: `<div>تبويبات فيها عمل غير محفوظ:</div><ul style="margin:.5rem 0 0;padding-inline-start:1.25rem;list-style:disc">${unsaved.map((t) => `<li>${esc(t.title)}${countOf(t) ? ` (عدد الأصناف ${countOf(t)})` : ''}</li>`).join('')}</ul>`,
    actions: [
      ...(clean.length ? [{ label: 'إغلاق المحفوظة فقط', cls: 'primary', onClick: () => { remove(...clean); } }] : []),
      { label: 'إغلاق الكل دون حفظ', cls: 'danger', onClick: () => { remove(...list); } },
      { label: 'إلغاء' },
    ],
  });
}

// البرنامج مفتوح بنافذتين على نفس الحاسبة: ما حُفظ أو أُغلق في إحداهما لا يبقى مسودة في الأخرى (حتى لا يُباع مرتين)
function onStorage(e) {
  if (!H || !e.key || !e.key.startsWith(prefix())) return;
  const t = find(e.key.slice(prefix().length));
  if (!t) return;
  const draftIn = (v) => { try { return v ? JSON.parse(v).draft : null; } catch (_) { return null; } };
  const ours = t.page && !t.loading && !t.failed ? asJson(t.page.snapshot()) : asJson(t.draft);
  const prev = asJson(draftIn(e.oldValue));
  const next = asJson(draftIn(e.newValue));
  if (ours !== prev || ours === next) return; // عندنا عمل مختلف لا يُمس، أو لا تغيير
  if (!e.newValue) { remove(t); return; }
  t.draft = JSON.parse(next);
  t.last = next;
  if (t === active) mount(t); else unmount(t);
  paint();
}

setInterval(flush, 1000);
window.addEventListener('storage', onStorage);
window.addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
