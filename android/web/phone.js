// © 2026 Lava Tools — MIT License (see LICENSE)
// واجهة الهاتف: الطباعة والمعاينة داخل التطبيق، وحفظ الملفات في التنزيلات. APP = جسر جافا للواجهة (بلا أي وصول لملفات البيانات)
'use strict';
(function () {
  const APP = window.APP; if (!APP || window.__back) return;
  document.documentElement.classList.add('on-phone');
  const css = document.createElement('style');
  css.textContent = `#pv{position:fixed;inset:0;z-index:9998;background:#e2e8f0;display:flex;flex-direction:column}
    #pv .bar{display:flex;gap:.5rem;padding:.5rem;background:#0f172a}#pv .bar button{flex:1;font:inherit;font-weight:700;padding:.65rem;border:0;border-radius:.6rem;background:#fff;color:#0f172a}
    #pv .bar button:first-child{background:#2563eb;color:#fff}#pv .wrap{flex:1;overflow:auto}#pv iframe{border:0;background:#fff;display:block;transform-origin:top right}`;
  document.head.appendChild(css);
  // جهاز فرعي: التحديث من الجهاز الرئيسي نفسه
  const lan = () => JSON.parse(APP.lan()); const isFar = lan().far;
  if (isFar) css.textContent += '[data-updask],[data-check],[data-inst]{display:none!important}';
  window.__lan = { state: lan, share: (on) => APP.share(on), link: () => APP.link(), unlink: () => APP.unlink() };
  let box = null;
  const close = () => { if (box) { box.remove(); box = null; } };
  window.__back = () => { // زر الرجوع: المعاينة ثم القائمة الجانبية ثم النافذة المفتوحة
    if (box) { close(); return true; }
    const sb = document.querySelector('.sidebar.open'); if (sb) { sb.classList.remove('open'); return true; }
    return false;
  };
  const native = window.open;
  window.open = function (url) {
    if (url) return native.apply(window, arguments);
    close();
    box = document.createElement('div'); box.id = 'pv'; box.dir = 'rtl';
    box.innerHTML = '<div class="bar"><button>طباعة أو حفظ PDF</button><button>إغلاق</button></div><div class="wrap"><iframe></iframe></div>';
    document.body.appendChild(box);
    const me = box; const fr = me.querySelector('iframe'); const wrap = me.querySelector('.wrap'); const w = fr.contentWindow;
    const fit = () => { // الورقة كاملة بعرض الشاشة
      if (box !== me || !w.document.body) return;
      const W = 794; fr.style.width = `${W}px`; const h = Math.max(w.document.documentElement.scrollHeight, 400); const k = Math.min(1, wrap.clientWidth / W);
      fr.style.height = `${h}px`; fr.style.transform = `scale(${k})`; fr.style.marginBottom = `${-h * (1 - k)}px`; fr.style.marginLeft = `${-W * (1 - k)}px`;
    };
    const send = () => { w.document.querySelectorAll('input,textarea').forEach((i) => i.setAttribute('value', i.value)); APP.print(w.document.title || 'نقطة البيع', `<!doctype html>${w.document.documentElement.outerHTML}`); };
    const [b1, b2] = me.querySelectorAll('.bar button'); b1.onclick = send; b2.onclick = close;
    // الطباعة التلقائية عند الفتح تعرض المعاينة فقط، والطباعة بضغطة
    w.print = () => { fit(); if (w.navigator.userActivation && w.navigator.userActivation.isActive && Date.now() - born > 900) send(); };
    w.close = close;
    const born = Date.now(); [50, 300, 900, 2000].forEach((t) => setTimeout(fit, t));
    return w;
  };
  // التنزيل: كل ملفات البرنامج تمر من رابط blob
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download || !this.href.startsWith('blob:')) { click.call(this); return; }
    const name = this.download;
    fetch(this.href).then((r) => r.arrayBuffer()).then((buf) => {
      const u = new Uint8Array(buf); const id = APP.saveBegin(name);
      for (let i = 0; i < u.length; i += 393216) { let s = ''; const e = Math.min(u.length, i + 393216); for (let j = i; j < e; j += 32768) s += String.fromCharCode.apply(null, u.subarray(j, Math.min(e, j + 32768))); APP.saveChunk(id, btoa(s)); }
      APP.saveEnd(id);
    });
  };
}());
