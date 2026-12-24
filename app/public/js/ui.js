// © 2026 Lava Tools — MIT License (see LICENSE)
// مكوّنات الواجهة المشتركة
import { ICONS } from './icons.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export const fmt = (n) => {
  const v = Number(n || 0);
  return Math.round(v).toLocaleString('en-US');
};
export const fmtDec = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: d });
export const fmtDate = (s) => (s ? String(s).slice(0, 10) : '');
export const fmtDT = (s) => (s ? String(s).slice(0, 16).replace('T', ' ') : '');
export const today = () => {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const daysAgo = (n) => {
  const d = new Date(Date.now() - n * 86400000);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const parseNum = (v) => {
  const s = String(v ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,\s٬]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

export function icon(name, cls = 'ico') {
  const body = ICONS[name] || '';
  return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function toast(msg, type = 'info', ms = 3500) {
  const box = document.getElementById('toasts');
  const el = h(`<div class="toast ${type === 'err' ? 'err' : type === 'ok' ? 'ok' : type === 'warn' ? 'warn' : ''}">${esc(msg)}</div>`);
  box.appendChild(el);
  setTimeout(() => el.remove(), type === 'err' ? Math.max(ms, 6000) : ms);
}

// نافذة منبثقة: body نص HTML أو عنصر؛ actions [{label, cls, onClick(close) → false لإبقائها}]
export function modal({
  title, body, actions = [], size = '', onClose, closeOnBg = false,
}) {
  const root = document.getElementById('modals');
  const bg = h(`<div class="modal-bg"><div class="modal ${size}">
    <div class="modal-h"><h3>${esc(title)}</h3><button class="btn ghost sm" data-x>${icon('x')}</button></div>
    <div class="modal-b"></div><div class="modal-f"></div></div></div>`);
  const b = bg.querySelector('.modal-b');
  if (typeof body === 'string') b.innerHTML = body; else if (body) b.appendChild(body);
  const f = bg.querySelector('.modal-f');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    bg.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape' && bg === root.lastElementChild) close(); };
  document.addEventListener('keydown', onKey);
  actions.forEach((a) => {
    const btn = h(`<button class="btn ${a.cls || ''}">${a.icon ? icon(a.icon, 'ico-sm') : ''}${esc(a.label)}</button>`);
    btn.addEventListener('click', async () => {
      if (!a.onClick) { close(); return; }
      btn.disabled = true;
      try {
        const r = await a.onClick(close, bg);
        if (r !== false) close();
      } catch (e) { /* الخطأ ظهر بالتنبيه */ } finally { btn.disabled = false; }
    });
    f.appendChild(btn);
  });
  if (!actions.length) f.remove();
  bg.querySelector('[data-x]').addEventListener('click', close);
  if (closeOnBg) bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  root.appendChild(bg);
  const first = bg.querySelector('input:not([type=checkbox]):not([readonly]), select, textarea');
  if (first) setTimeout(() => first.focus(), 30);
  return { el: bg, close, body: b };
}

export function confirmBox(msg, { okLabel = 'تأكيد', danger = false, title = 'تأكيد' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title,
      size: 'sm',
      body: `<div style="white-space:pre-line">${esc(msg)}</div>`,
      actions: [
        { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => { done = true; resolve(true); } },
        { label: 'إلغاء', onClick: () => { done = true; resolve(false); } },
      ],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

export function promptBox(title, { label = '', value = '', type = 'text', okLabel = 'حفظ' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      size: 'sm',
      body: `<label class="fld">${esc(label)}</label><input class="inp ${type === 'number' ? 'num' : ''}" value="${esc(value)}" data-v>`,
      actions: [
        { label: okLabel, cls: 'primary', onClick: (c, el) => { done = true; resolve(el.querySelector('[data-v]').value); } },
        { label: 'إلغاء', onClick: () => { done = true; resolve(null); } },
      ],
      onClose: () => { if (!done) resolve(null); },
    });
    m.el.querySelector('[data-v]').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { done = true; resolve(e.target.value); m.close(); }
    });
  });
}

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// جدول: cols [{key, label, cls:'n', render(row)}]
export function table(cols, rows, {
  empty = 'لا توجد بيانات', rowAttr, foot, rowClass,
} = {}) {
  if (!rows || !rows.length) return `<div class="empty">${esc(empty)}</div>`;
  const th = cols.map((c) => `<th class="${c.cls || ''}" ${c.w ? `style="width:${c.w}"` : ''}>${c.label}</th>`).join('');
  const tr = rows.map((r, i) => `<tr ${rowAttr ? rowAttr(r, i) : ''} class="${rowClass ? rowClass(r) : ''}">${cols.map((c) => `<td class="${c.cls || ''}">${c.render ? c.render(r, i) : esc(r[c.key])}</td>`).join('')}</tr>`).join('');
  const tf = foot ? `<tfoot><tr>${cols.map((c) => `<td class="${c.cls || ''}">${foot[c.key] ?? ''}</td>`).join('')}</tr></tfoot>` : '';
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody>${tf}</table></div>`;
}

export function badge(text, color = 'gray') {
  return `<span class="bdg ${color}">${esc(text)}</span>`;
}

// حقل بحث باقتراحات (منتجات، زبائن…)
// fetcher(q) → [{label, sub, value}]
export function autocomplete(input, fetcher, onPick, { minLen = 1, delay = 200 } = {}) {
  const wrap = input.parentElement;
  wrap.classList.add('ac');
  let list = null;
  let items = [];
  let hi = -1;
  const closeList = () => { if (list) { list.remove(); list = null; } hi = -1; };
  const render = () => {
    closeList();
    if (!items.length) return;
    list = h('<div class="ac-list"></div>');
    items.forEach((it, i) => {
      const el = h(`<div class="ac-item ${i === hi ? 'hi' : ''}"><span>${esc(it.label)}</span><small>${esc(it.sub || '')}</small></div>`);
      el.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
      list.appendChild(el);
    });
    wrap.appendChild(list);
  };
  const pick = (i) => {
    const it = items[i];
    closeList();
    if (it) onPick(it);
  };
  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < minLen) { items = []; closeList(); return; }
    try { items = await fetcher(q); } catch (_) { items = []; }
    hi = items.length ? 0 : -1;
    render();
  }, delay);
  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    if (!list) return;
    if (e.key === 'ArrowDown') { hi = Math.min(hi + 1, items.length - 1); render(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { hi = Math.max(hi - 1, 0); render(); e.preventDefault(); }
    if (e.key === 'Enter' && hi >= 0) { pick(hi); e.preventDefault(); e.stopPropagation(); }
    if (e.key === 'Escape') closeList();
  });
  input.addEventListener('blur', () => setTimeout(closeList, 150));
  return { close: closeList };
}

// رمز الاسترجاع: يظهر مرة واحدة ليكتبه صاحب المحل ويحتفظ به
export function showRecovery(code) {
  modal({
    title: 'رمز استرجاع كلمة السر',
    size: 'sm',
    body: `<div style="text-align:center"><div class="alert amber" style="text-align:right">اكتب هذا الرمز على ورقة واحفظه عندك. إذا نسيت كلمة السر فهو الطريقة الوحيدة للدخول، ولا يستطيع أحد من خارج المحل إرجاعها لك.</div>
      <div class="mono" dir="ltr" data-rec style="font-size:1.6rem;font-weight:800;letter-spacing:.08em;margin:.8rem 0">${esc(code)}</div></div>`,
    actions: [{ label: 'كتبته وحفظته', cls: 'primary' }],
  });
}

// طباعة HTML بنافذة منفصلة (قوائم التجهيز، الفواتير…)
export function printHTML(title, inner, { width = '210mm' } = {}) {
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) { toast('اسمح بالنوافذ المنبثقة للطباعة', 'warn'); return; }
  w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(title)}</title>
  <link rel="stylesheet" href="${location.origin}/css/font.css">
  <style>
    body{font-family:Cairo,'Segoe UI',Tahoma,sans-serif;margin:0;padding:8mm;color:#111;font-size:12px}
    .page{max-width:${width};margin:auto}
    h1,h2,h3{margin:.2em 0}
    table{width:100%;border-collapse:collapse;margin:.4em 0}
    th,td{border:1px solid #999;padding:4px 6px;text-align:right}
    th{background:#eee}
    .n{direction:ltr;text-align:left;white-space:nowrap}
    .muted{color:#666}.big{font-size:15px;font-weight:700}
    .sheet{page-break-after:always;padding-bottom:6mm}
    .sheet:last-child{page-break-after:auto}
    .hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #111;padding-bottom:4px;margin-bottom:6px}
    .box{width:14px;height:14px;border:1.5px solid #111;display:inline-block}
    @media print{body{padding:0}.noprint{display:none}}
  </style></head><body><div class="noprint" style="text-align:center;margin-bottom:8px">
  <button onclick="window.print()" style="font:inherit;padding:6px 18px">طباعة</button></div>
  <div class="page">${inner}</div><script>setTimeout(()=>window.print(),600)<\/script></body></html>`);
  w.document.close();
}

// قراءة ملف من المستخدم
export function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept || '';
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}

// عنصر حقل نموذج سريع
export function field(label, inner, cls = '') {
  return `<div class="${cls}"><label class="fld">${esc(label)}</label>${inner}</div>`;
}

export function pager(total, page, limit) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return `<div class="pager"><span>${fmt(total)} سجل — صفحة ${page} من ${pages}</span>
    <span class="row"><button class="btn sm" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>السابق</button>
    <button class="btn sm" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>التالي</button></span></div>`;
}
