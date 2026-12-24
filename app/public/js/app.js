// © 2026 Lava Tools — MIT License (see LICENSE)
// الهيكل: الدخول، القائمة الجانبية، التنقل بين الصفحات
import { api, setUnauthorizedHandler } from './api.js';
import {
  esc, icon, h, toast,
  showRecovery,
} from './ui.js';
import * as tabs from './tabs.js';

export const state = { user: null, company: '', version: '', settings: {} };

const NAV = [
  { path: 'pos', label: 'نقطة البيع', icon: 'store', perm: 'pos' },
  { path: 'purchases', label: 'المشتريات', icon: 'shopping-bag', perm: 'purchases' },
  { path: 'receipts', label: 'استلام البضائع', icon: 'truck', perm: 'inventory.view' },
  { path: 'inventory', label: 'المخزون', icon: 'warehouse', perm: 'inventory.view' },
  { path: 'products', label: 'المنتجات', icon: 'package', perm: 'products.view' },
  { path: 'finance', label: 'المالية', icon: 'banknote', perm: ['finance', 'commitments', 'capital'] },
  { path: 'reports', label: 'التقارير', icon: 'layout-dashboard', perm: 'reports' },
  { path: 'settings', label: 'الإعدادات', icon: 'settings', perm: 'admin' },
  { path: 'support', label: 'الدعم والشكاوي', icon: 'message-square' }, // لكل مستخدم
];

export function can(perm) {
  if (!state.user) return false;
  const list = Array.isArray(perm) ? perm : [perm];
  return list.some((p) => state.user.perms.includes(p));
}

export function navigate(path) {
  if (location.hash === `#/${path}`) route();
  else location.hash = `#/${path}`;
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q] = raw.split('?');
  const parts = p.split('/').filter(Boolean);
  return { page: parts[0] || '', parts: parts.slice(1), query: Object.fromEntries(new URLSearchParams(q || '')) };
}

const app = document.getElementById('app');

async function boot() {
  setUnauthorizedHandler(() => { tabs.stop(); state.user = null; showLogin(); });
  let st;
  try {
    st = await api.get('/api/auth/status');
  } catch (_) {
    app.innerHTML = '<div class="login-wrap"><div class="box box-b">تعذّر الاتصال بالبرنامج</div></div>';
    return;
  }
  state.company = st.company_name;
  state.version = st.version;
  document.title = `${st.company_name || 'نظام نقطة البيع'}`;
  if (st.needs_setup) { showSetup(); return; }
  if (!st.user) { showLogin(); return; }
  state.user = st.user;
  await loadSettings();
  renderLayout();
}

async function loadSettings() {
  try { state.settings = (await api.get('/api/settings')).settings; } catch (_) { state.settings = {}; }
}

function showSetup() {
  app.innerHTML = `<div class="login-wrap"><div class="login box box-b">
    <div class="logo"><b>نظام نقطة البيع</b><div class="muted small">أول تشغيل — أنشئ حساب المدير</div></div>
    <form data-f class="fgrid" style="grid-template-columns:1fr">
      <div><label class="fld">اسم المحل</label><input class="inp" name="company_name" required value="${esc(state.company || '')}"></div>
      <div><label class="fld">الاسم</label><input class="inp" name="full_name" required></div>
      <div><label class="fld">اسم المستخدم</label><input class="inp" name="username" required autocomplete="off"></div>
      <div><label class="fld">كلمة المرور</label><input class="inp" name="password" type="password" required></div>
      <button class="btn primary">إنشاء والدخول</button>
    </form></div></div>`;
  app.querySelector('[data-f]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const r = await api.post('/api/auth/setup', fd);
    state.user = r.user;
    await loadSettings();
    renderLayout();
    showRecovery(r.recovery_code);
  });
}

async function showRecover() {
  const { modal } = await import('./ui.js');
  const body = h(`<div class="fgrid" style="grid-template-columns:1fr"><div><label class="fld">رمز الاسترجاع</label><input class="inp mono" dir="ltr" data-c placeholder="XXXX-XXXX-XXXX" autocomplete="off"></div>
    <div><label class="fld">كلمة السر الجديدة للمدير</label><input class="inp" type="password" data-p autocomplete="new-password"></div></div>`);
  modal({
    title: 'نسيت كلمة السر',
    size: 'sm',
    body,
    actions: [{
      label: 'تغيير كلمة السر',
      cls: 'primary',
      onClick: async () => {
        const r = await api.post('/api/auth/recover', { code: body.querySelector('[data-c]').value, password: body.querySelector('[data-p]').value });
        toast(`تغيّرت كلمة السر — اسم المستخدم: ${r.username}`, 'ok', 8000);
        setTimeout(() => showRecovery(r.recovery_code), 100);
      },
    }, { label: 'إلغاء' }],
  });
}

function showLogin() {
  app.innerHTML = `<div class="login-wrap"><div class="login box box-b">
    <div class="logo"><b>${esc(state.company || 'نظام نقطة البيع')}</b><div class="muted small">تسجيل الدخول</div></div>
    <form data-f class="fgrid" style="grid-template-columns:1fr">
      <div><label class="fld">اسم المستخدم</label><input class="inp" name="username" required autocomplete="username"></div>
      <div><label class="fld">كلمة المرور</label><input class="inp" name="password" type="password" required autocomplete="current-password"></div>
      <button class="btn primary">دخول</button>
    </form><div class="small" style="text-align:center;margin-top:.75rem"><a href="#" data-forgot>نسيت كلمة السر؟</a></div>
    <div class="muted small" style="text-align:center;margin-top:.5rem">النسخة ${esc(state.version)}</div></div></div>`;
  app.querySelector('[data-forgot]').addEventListener('click', (e) => {
    e.preventDefault();
    showRecover();
  });
  const f = app.querySelector('[data-f]');
  f.username.focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    const r = await api.post('/api/auth/login', fd, { allow401: true });
    state.user = r.user;
    await loadSettings();
    renderLayout();
  });
}

let mainEl = null;

function renderLayout() {
  const collapsed = localStorage.getItem('sb_collapsed') === '1';
  const items = NAV.filter((n) => !n.perm || can(n.perm));
  app.innerHTML = `<div class="layout">
    <aside class="sidebar ${collapsed ? 'collapsed' : ''}" data-sb>
      <div class="brand"><b>نقطة البيع</b>
        <button class="btn ghost sm" data-collapse title="طي القائمة">${icon('menu')}</button></div>
      <div class="who"><small>مرحباً — ${esc(state.user.role_name || '')}</small><div class="row" style="justify-content:space-between"><span style="font-weight:600">${esc(state.user.full_name)}</span>
        ${can('admin') ? `<button class="btn ghost sm" data-bell title="التبليغات (الفواتير الملغاة)" style="position:relative">${icon('bell', 'ico-sm')}<b class="cnt hide" data-bellcnt style="position:absolute;top:-4px;left:-4px;background:var(--red);color:#fff;border-radius:999px;font-size:.65rem;padding:0 .35rem"></b></button>` : ''}</div></div>
      <nav>${items.map((n) => `<a class="sb-item" href="#/${n.path}" data-nav="${n.path}">${icon(n.icon)}<span>${n.label}</span><b class="cnt hide" data-cnt="${n.path}"></b></a>`).join('')}</nav>
      <div class="foot"><button class="sb-item btn ghost" style="width:100%;justify-content:flex-start;border:0" data-logout>${icon('log-out')}<span>تسجيل الخروج</span></button></div>
    </aside>
    <div class="grow" style="min-width:0" data-grow>
      <div class="mobile-bar"><b style="color:var(--primary)">${esc(state.company)}</b><button class="btn ghost" data-mnav>${icon('menu')}</button></div>
      <div class="tabbar" data-tabbar></div>
      <main class="main" data-main></main>
      <div data-tabviews></div>
    </div></div>`;
  mainEl = app.querySelector('[data-main]');
  const sb = app.querySelector('[data-sb]');
  app.querySelector('[data-collapse]').addEventListener('click', () => {
    sb.classList.toggle('collapsed');
    localStorage.setItem('sb_collapsed', sb.classList.contains('collapsed') ? '1' : '0');
  });
  app.querySelector('[data-mnav]').addEventListener('click', () => sb.classList.toggle('open'));
  sb.addEventListener('click', (e) => { if (e.target.closest('[data-nav]')) sb.classList.remove('open'); });
  app.querySelector('[data-bell]')?.addEventListener('click', showNotifications);
  app.querySelector('[data-logout]').addEventListener('click', async () => {
    tabs.flush();
    await api.post('/api/auth/logout');
    tabs.stop();
    history.replaceState(null, '', '#/'); // الداخل بعده يبدأ من صفحته الأولى، وتبويبات كل مستخدم له وحده
    state.user = null;
    showLogin();
  });
  tabs.start({
    grow: app.querySelector('[data-grow]'), uid: state.user.id, can, version: state.version, ctx: pageCtx(),
  });
  if (!location.hash || location.hash === '#/' || !items.some((n) => n.path === parseHash().page)) {
    location.hash = `#/${items[0] ? items[0].path : 'pos'}`;
  } else route();
  refreshCounters();
  watchUpdate();
}

const pageCtx = () => ({
  can, state, navigate, refreshCounters, tabs: { on: () => tabs.usable(''), purchase: tabs.purchase },
});
let currentPage = null;
let basePage = ''; // صفحة القائمة الجانبية المرسومة (تبقى مخفية خلف التبويب إن كانت تُستأنف)
let baseY = 0;
function dropBase() {
  if (currentPage && currentPage.destroy) { try { currentPage.destroy(); } catch (_) { /* ignore */ } }
  currentPage = null;
  basePage = '';
  mainEl.innerHTML = '';
}
async function route() {
  if (!state.user || !mainEl) return;
  const { page, parts, query } = parseHash();
  app.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === page));
  const nav = NAV.find((n) => n.path === page);
  if (!nav || (nav.perm && !can(nav.perm))) {
    tabs.leave();
    mainEl.hidden = false;
    mainEl.innerHTML = '<div class="empty">لا تملك صلاحية هذه الصفحة</div>';
    return;
  }
  if (tabs.kindOf(page, parts) && tabs.usable([page, ...parts].join('/'))) {
    if (!mainEl.hidden) {
      baseY = window.scrollY;
      if (!currentPage || !currentPage.resume) dropBase();
      mainEl.hidden = true;
    }
    if (!tabs.open(page, parts)) location.replace(`#/${page}`);
    return;
  }
  tabs.leave();
  const behind = mainEl.hidden;
  mainEl.hidden = false;
  if (behind && basePage === page && !parts.length && currentPage && currentPage.resume) { currentPage.resume(); window.scrollTo(0, baseY); return; }
  dropBase();
  mainEl.innerHTML = '<div class="empty">جارِ التحميل…</div>';
  try {
    const mod = await import(`./pages/${page}.js?v=${state.version}`);
    currentPage = mod;
    basePage = page;
    await mod.render(mainEl, { ...pageCtx(), parts, query });
  } catch (e) {
    console.error(e);
    mainEl.innerHTML = `<div class="alert red">تعذّر فتح الصفحة: ${esc(e.message)}</div>`;
  }
}

// عدّاد القائمة: فواتير شراء تنتظر الاستلام
export async function refreshCounters() {
  try {
    const c = await api.get('/api/shop/counters', { quiet: true });
    const set = (k, v) => {
      const el = app.querySelector(`[data-cnt="${k}"]`);
      if (!el) return;
      el.textContent = v;
      el.classList.toggle('hide', !v);
    };
    set('receipts', c.receipts_pending || 0);
    if (can('admin')) {
      const n = await api.get('/api/notifications?limit=1', { quiet: true });
      const b = app.querySelector('[data-bellcnt]');
      if (b) { b.textContent = n.unread; b.classList.toggle('hide', !n.unread); }
    }
  } catch (_) { /* ignore */ }
}

// تبليغات الإلغاء (داخل البرنامج فقط)
async function showNotifications() {
  const { modal } = await import('./ui.js');
  const d = await api.get('/api/notifications?limit=100');
  modal({
    title: `التبليغات${d.unread ? ` (${d.unread} جديد)` : ''}`,
    size: 'lg',
    body: d.rows.length ? `<table class="tbl"><thead><tr><th>الوقت</th><th>التبليغ</th><th>التفاصيل</th><th>بواسطة</th></tr></thead><tbody>
      ${d.rows.map((n) => `<tr style="${n.read_at ? '' : 'background:#fef2f2'}"><td class="small">${esc(String(n.at).slice(0, 16))}</td><td><b>${esc(n.title)}</b></td>
      <td class="small">${esc(n.body || '')}</td><td class="small">${esc(n.by_name || '')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">لا توجد تبليغات</div>',
    actions: [{ label: 'تعليم الكل كمقروء', cls: 'primary', onClick: async () => { await api.post('/api/notifications/read'); refreshCounters(); } }, { label: 'إغلاق' }],
  });
}
setInterval(refreshCounters, 60000);

// بعد تحديث البرنامج (عن بُعد أو من ملف): شريط «نسخة جديدة» يعيد فتح الصفحة عند الضغط (لا إعادة تلقائية حتى لا يضيع عمل مفتوح)
let updBar = null;
async function watchVersion() {
  if (updBar || !state.version) return;
  try {
    const s = await fetch('/api/auth/status', { cache: 'no-store' }).then((x) => x.json());
    if (s.version && s.version !== state.version) {
      updBar = h(`<div class="upd-bar">${icon('refresh-cw', 'ico-sm')}<span>تحدّث البرنامج إلى النسخة <b>${esc(s.version)}</b> — احفظ عملك ثم اضغط «إعادة التحميل»</span><button class="btn sm primary">إعادة التحميل</button></div>`);
      updBar.querySelector('button').addEventListener('click', () => location.reload());
      document.body.appendChild(updBar);
    }
  } catch (_) { /* البرنامج يُعاد تشغيله */ }
}
setInterval(watchVersion, 30000);

// إشعار «يوجد تحديث»: للمدير فقط. لا يُنزَّل ولا يُثبَّت شيء إلا بضغط «نعم»، و«لاحقاً» يخفيه إلى الغد
let askBar = null;
const today = () => new Date().toLocaleDateString('en-CA');
async function watchUpdate() {
  if (askBar && (!state.user || updBar)) { askBar.remove(); askBar = null; }
  if (askBar || updBar || !state.user || !can('admin')) return;
  let u;
  try { u = await api.get('/api/system/update/state', { quiet: true }); } catch (_) { return; }
  if (askBar || !u.available || localStorage.getItem('upd_later') === `${u.available}|${today()}`) return;
  const v = u.available;
  const bar = h(`<div class="upd-bar upd-ask" data-updask><div class="grow"><b>يوجد تحديث جديد للبرنامج (${esc(v)})</b>${u.available_notes ? `<div class="small">${esc(u.available_notes)}</div>` : ''}
    <div class="small">هل ترغب بالتحديث؟ يُعاد تشغيل البرنامج خلال ثوانٍ، وبياناتك تبقى كما هي.</div></div>
    <div class="row"><button class="btn primary sm" data-yes>نعم، حدّث الآن</button><button class="btn sm" data-later>لاحقاً</button></div></div>`);
  askBar = bar;
  document.body.appendChild(bar);
  const close = () => { bar.remove(); if (askBar === bar) askBar = null; };
  bar.querySelector('[data-later]').addEventListener('click', () => { localStorage.setItem('upd_later', `${v}|${today()}`); close(); });
  bar.querySelector('[data-yes]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = 'جارِ التنزيل…';
    try {
      const r = await api.post('/api/system/update/check', {});
      if (!r.ready) throw new Error('offline');
      tabs.flush();
      const i = await api.post('/api/system/update/install', {});
      close();
      (await import(`./pages/settings.js?v=${state.version}`)).waitRestart(i.version);
    } catch (_) {
      toast('تعذّر تنزيل التحديث، تأكد من الإنترنت وحاول ثانيةً', 'warn');
      b.disabled = false;
      b.textContent = 'نعم، حدّث الآن';
    }
  });
}
setInterval(watchUpdate, 60000);

window.addEventListener('hashchange', route);
window.addEventListener('unhandledrejection', (e) => { if (e.reason && !e.reason.status) console.warn(e.reason); });
boot();

export { toast, h };
