// © 2026 Lava Tools — MIT License (see LICENSE)
// الدعم والشكاوي: رقم الهاتف والمشكلة تصل إلى لافا تولز عند الضغط على «إرسال» فقط
import { api } from '../api.js';
import { esc, field, icon } from '../ui.js';

const KEY = 'support_draft';
const draft = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (_) { return {}; } };

export function render(el, ctx) {
  const st = ctx.state.settings; const d = { phone: '', shop: st.company_name || '', text: '', ...draft() };
  el.innerHTML = `<div class="page-head"><h1>الدعم والشكاوي</h1></div>
    <div class="box" style="max-width:40rem"><form class="box-b" data-sup novalidate>
      <p style="margin:0 0 1rem">اكتب مشكلتك أو شكواك أو أي شيء تحتاجه، ونتواصل معك على رقمك.</p>
      <div class="fgrid">${field('رقم الهاتف', `<input class="inp" name="phone" type="tel" dir="ltr" maxlength="20" placeholder="0770 123 4567" value="${esc(d.phone)}">`)}
      ${field('اسم المحل (اختياري)', `<input class="inp" name="shop" maxlength="60" value="${esc(d.shop)}">`)}
      ${field('المشكلة أو الطلب', `<textarea class="inp" name="text" rows="6" maxlength="1000">${esc(d.text)}</textarea>`, 'full')}</div>
      <p class="muted small" style="margin:.75rem 0">يصلنا ما تكتبه هنا ورقم نسخة البرنامج فقط. الإرسال يحتاج إنترنت.</p>
      <button type="submit" class="btn primary" data-send>${icon('send', 'ico-sm')}إرسال</button></form></div>`;
  const f = el.querySelector('[data-sup]'); const b = f.querySelector('[data-send]');
  const val = () => Object.fromEntries(['phone', 'shop', 'text'].map((k) => [k, f.elements[k].value]));
  f.addEventListener('input', () => { try { sessionStorage.setItem(KEY, JSON.stringify(val())); } catch (_) { /* بلا تخزين */ } });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (b.disabled) return;
    b.disabled = true;
    const v = val();
    try { await api.post('/api/support', v); } catch (_) { b.disabled = false; return; } // السبب يظهر بالإشعار، والنص يبقى
    sessionStorage.removeItem(KEY);
    f.innerHTML = `<div class="alert green" data-sent>وصلتنا رسالتك، ونتواصل معك على الرقم <b dir="ltr">${esc(v.phone)}</b>.</div><button type="button" class="btn" data-more>رسالة أخرى</button>`;
    f.querySelector('[data-more]').addEventListener('click', () => render(el, ctx));
  });
}
