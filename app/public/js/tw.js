// © 2026 Lava Tools — MIT License (see LICENSE)
// عناصر واجهة بنفس مكونات البرنامج الحالي (Button / Modal / ConfirmDialog / Drawer) وبكلاسات theme.css نفسها
import { esc, icon } from './ui.js';

export const fmtA = (n) => {
  const v = Number(n);
  if (n === null || n === undefined || Number.isNaN(v)) return '0';
  return new Intl.NumberFormat('en-US').format(v);
};
export const enDigits = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
// رقم هاتف عراقي: أرقام فقط، 964 ⇐ 0، ويبدأ بـ0، حد أقصى 11
export function iraqiPhone(v) {
  let d = enDigits(v).replace(/[^0-9]/g, '');
  if (d.startsWith('964')) d = `0${d.slice(3)}`;
  if (d.length > 0 && !d.startsWith('0')) d = `0${d}`;
  return d.slice(0, 11);
}
export const spin = (cls = 'w-4 h-4') => icon('loader-2', `${cls} animate-spin`);

const BV = {
  primary: 'bg-primary-600 text-white hover:bg-primary-700 focus:ring-primary-500',
  secondary: 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 focus:ring-primary-500',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500',
  success: 'bg-green-600 text-white hover:bg-green-700 focus:ring-green-500',
  ghost: 'bg-transparent text-gray-600 hover:bg-gray-100 focus:ring-gray-500',
};
const BS = { sm: 'px-3 py-1.5 text-sm', md: 'px-4 py-2 text-sm', lg: 'px-6 py-3 text-base' };
export function btnCls(v = 'primary', s = 'md', extra = '') {
  return `inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${BV[v] || BV.primary} ${BS[s] || BS.md} ${extra}`;
}
export function btn(v, s, inner, attrs = '', extra = '') {
  const type = /(^|\s)type\s*=/.test(attrs) ? '' : 'type="button" ';
  return `<button ${type}class="${btnCls(v, s, extra)}" ${attrs}>${inner}</button>`;
}
// زر بحالة تحميل (مثل loading بالبرنامج الحالي)
export function busy(b, on) {
  if (!b) return;
  if (on) {
    if (b.dataset.busy) return;
    b.dataset.busy = '1';
    b.dataset.lbl = b.innerHTML;
    b.disabled = true;
    b.innerHTML = `${spin()}${b.innerHTML}`;
  } else if (b.dataset.busy) {
    delete b.dataset.busy;
    b.disabled = false;
    b.innerHTML = b.dataset.lbl;
  }
}

function root() { return document.getElementById('modals'); }
function mount(html) {
  const wrap = document.createElement('div');
  wrap.className = 'tw-layer';
  wrap.innerHTML = html;
  root().appendChild(wrap);
  return wrap;
}
const stack = [];
export const closeModals = () => [...stack].reverse().forEach((x) => x.close());
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !stack.length) return;
  const top = stack[stack.length - 1];
  if (top.esc) { e.preventDefault(); top.close(); }
});

const MSIZE = {
  sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl', '2xl': 'max-w-6xl', '4xl': 'max-w-7xl', full: 'max-w-[90vw]',
};
// Modal — نفس الرأس والمحتوى والأحجام
export function twModal({
  title, body = '', size = 'md', closeOnOverlay = true, closeOnEscape = true, onClose, showClose = true,
}) {
  const wrap = mount(`<div class="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black bg-opacity-50" data-ov>
    <div class="bg-white shadow-xl w-full h-[100dvh] max-h-[100dvh] sm:h-auto sm:rounded-xl sm:max-h-[90vh] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200 ${MSIZE[size] || MSIZE.md}" role="dialog" aria-modal="true">
      ${title || showClose ? `<div class="flex items-center justify-between px-6 py-4 border-b border-gray-200">
        ${title ? `<h2 class="text-lg font-semibold text-gray-900">${esc(title)}</h2>` : ''}
        ${showClose ? `<button type="button" data-mx class="p-2 -m-2 rounded-lg hover:bg-gray-100 transition-colors mr-auto" aria-label="إغلاق">${icon('x', 'w-5 h-5 text-gray-500')}</button>` : ''}
      </div>` : ''}
      <div class="modal-content flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6" data-mb></div>
    </div></div>`);
  const bodyEl = wrap.querySelector('[data-mb]');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  const api = { el: wrap, body: bodyEl, esc: closeOnEscape, close };
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    wrap.remove();
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    if (onClose) onClose();
  }
  stack.push(api);
  wrap.querySelector('[data-mx]')?.addEventListener('click', close);
  wrap.querySelector('[data-ov]').addEventListener('click', (e) => { if (e.target === e.currentTarget && closeOnOverlay) close(); });
  const f = wrap.querySelector('[autofocus]');
  if (f) setTimeout(() => f.focus(), 30);
  return api;
}

// نافذة منبثقة خفيفة بمحتوى حر (مثل نوافذ الاستبدال/تغيير المنتج بالبرنامج الحالي)
export function twPlain(inner, { z = 'z-50', onClose, closeOnOverlay = false } = {}) {
  const wrap = mount(`<div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center ${z}" data-ov>${inner}</div>`);
  const api = { el: wrap, esc: true, close };
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    wrap.remove();
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    if (onClose) onClose();
  }
  stack.push(api);
  wrap.querySelector('[data-ov]').addEventListener('click', (e) => { if (e.target === e.currentTarget && closeOnOverlay) close(); });
  const f = wrap.querySelector('[autofocus]');
  if (f) setTimeout(() => f.focus(), 30);
  return api;
}

// ConfirmDialog — يرجّع true / false / 'extra'
const CV = {
  default: { header: 'from-blue-500 to-indigo-500', btn: 'bg-blue-600 hover:bg-blue-700' },
  danger: { header: 'from-red-500 to-rose-500', btn: 'bg-red-600 hover:bg-red-700' },
  success: { header: 'from-emerald-500 to-teal-500', btn: 'bg-emerald-600 hover:bg-emerald-700' },
};
export function twConfirm(message, opts = {}) {
  const o = typeof opts === 'string' ? { variant: opts } : opts;
  const v = CV[o.variant] || CV.default;
  return new Promise((resolve) => {
    const wrap = mount(`<div class="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black bg-opacity-40" data-ov>
      <div class="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        ${o.title ? `<div class="bg-gradient-to-l ${v.header} px-6 py-4 text-white font-semibold text-base">${esc(o.title)}</div>` : ''}
        <div class="p-6">
          <p class="text-gray-800 text-sm leading-relaxed whitespace-pre-line mb-6">${esc(message)}</p>
          <div class="flex flex-wrap gap-3 justify-end">
            <button type="button" data-r="0" class="px-4 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">${esc(o.cancelText || 'إلغاء')}</button>
            ${o.extraText ? `<button type="button" data-r="x" class="px-4 py-2 text-sm rounded-lg text-white bg-blue-600 hover:bg-blue-700">${esc(o.extraText)}</button>` : ''}
            <button type="button" data-r="1" class="px-4 py-2 text-sm rounded-lg text-white ${v.btn}">${esc(o.confirmText || 'تأكيد')}</button>
          </div>
        </div></div></div>`);
    const api = { el: wrap, esc: true, close: () => done(false) };
    let finished = false;
    function done(val) {
      if (finished) return;
      finished = true;
      wrap.remove();
      const i = stack.indexOf(api);
      if (i >= 0) stack.splice(i, 1);
      resolve(val);
    }
    stack.push(api);
    wrap.querySelector('[data-ov]').addEventListener('click', (e) => { if (e.target === e.currentTarget) done(false); });
    wrap.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => done(b.dataset.r === '1' ? true : b.dataset.r === 'x' ? 'extra' : false)));
    setTimeout(() => wrap.querySelector('[data-r="1"]')?.focus(), 30);
  });
}

// Drawer — درج ينزلق من اليمين
const DSIZE = {
  sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl',
};
export function twDrawer({
  title, body = '', footer = '', size = 'md', onClose,
}) {
  const wrap = mount(`<div class="fixed inset-0 bg-black z-40 transition-opacity duration-300 bg-opacity-50" data-ov aria-hidden="true"></div>
    <div class="fixed top-0 right-0 h-full bg-white shadow-xl z-50 transform transition-transform duration-300 ease-in-out flex flex-col w-full ${DSIZE[size] || DSIZE.md} translate-x-full" role="dialog" aria-modal="true" data-dw>
      <div class="flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-white">
        ${title ? `<h2 class="text-lg font-semibold text-gray-900">${esc(title)}</h2>` : ''}
        <button type="button" data-mx class="p-2 -m-2 rounded-lg hover:bg-gray-100 transition-colors mr-auto" aria-label="إغلاق">${icon('x', 'w-5 h-5 text-gray-500')}</button>
      </div>
      <div class="flex-1 overflow-y-auto p-6 custom-scrollbar" data-db></div>
      <div class="px-6 py-4 border-t border-gray-200 bg-white" data-df></div>
    </div>`);
  const bodyEl = wrap.querySelector('[data-db]');
  const footEl = wrap.querySelector('[data-df]');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  if (typeof footer === 'string') footEl.innerHTML = footer; else if (footer) footEl.appendChild(footer);
  if (!footer) footEl.remove();
  const panel = wrap.querySelector('[data-dw]');
  requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.replace('translate-x-full', 'translate-x-0')));
  const api = {
    el: wrap, body: bodyEl, footer: footEl, esc: true, close,
  };
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    panel.classList.replace('translate-x-0', 'translate-x-full');
    setTimeout(() => wrap.remove(), 250);
    const i = stack.indexOf(api);
    if (i >= 0) stack.splice(i, 1);
    if (onClose) onClose();
  }
  stack.push(api);
  wrap.querySelector('[data-mx]').addEventListener('click', close);
  wrap.querySelector('[data-ov]').addEventListener('click', close);
  return api;
}

// هل توجد نافذة مفتوحة (لا تحديث صامت تحتها)
export function anyOpen() { return stack.length > 0; }
