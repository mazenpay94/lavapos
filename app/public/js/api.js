// © 2026 Lava Tools — MIT License (see LICENSE)
// الاتصال بالخادم
import { toast } from './ui.js';

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

async function request(method, url, body, opts = {}) {
  const init = { method, headers: {}, credentials: 'same-origin' };
  if (body instanceof Blob || body instanceof ArrayBuffer) {
    init.body = body;
    init.headers['Content-Type'] = 'application/octet-stream';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (!opts.quiet) toast('تعذّر الاتصال بالبرنامج — تأكد أنه شغّال', 'err');
    throw e;
  }
  if (opts.raw) {
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      const err = new Error(j.error || `HTTP ${res.status}`);
      if (!opts.quiet) toast(err.message, 'err');
      throw err;
    }
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !opts.allow401) { onUnauthorized(); throw new Error(data.error || 'unauthorized'); }
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.data = data;
    err.status = res.status;
    if (!opts.quiet) toast(err.message, 'err');
    throw err;
  }
  return data;
}

export const api = {
  get: (url, opts) => request('GET', url, undefined, opts),
  post: (url, body, opts) => request('POST', url, body ?? {}, opts),
  put: (url, body, opts) => request('PUT', url, body ?? {}, opts),
  del: (url, opts) => request('DELETE', url, undefined, opts),
  upload: (url, file, opts) => request('POST', url, file, opts),
  // تنزيل ملف (إكسل…)
  async download(url, body) {
    const res = await request(body ? 'POST' : 'GET', url, body, { raw: true });
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const name = m ? decodeURIComponent(m[1]) : 'file.xlsx';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return name;
  },
};

export function qs(obj) {
  const p = new URLSearchParams();
  Object.entries(obj || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
}
