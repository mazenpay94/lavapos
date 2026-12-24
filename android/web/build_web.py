#!/usr/bin/env python3
"""يبني ملفات الويب للتطبيق من كود نسخة الحاسبة: build_web.py <مجلد app> <مجلد الناتج>
كل تعديل خاص بالهاتف مذكور هنا، ويرسب البناء إن تغيّر مكانه بالأصل."""
import base64, json, re, shutil, sys
from pathlib import Path
H = Path(__file__).resolve().parent; A = Path(sys.argv[1]); O = Path(sys.argv[2]); X = H.parent / 'vendor/x'
if O.exists(): shutil.rmtree(O)
shutil.copytree(A / 'public', O / 'public'); (O / 'srv').mkdir()

def patch(t, pairs, name):
    for a, b in pairs:
        if t.count(a) != 1: sys.exit(f'{name}: وُجد {t.count(a)} مرة: {a[:80]}')
        t = t.replace(a, b)
    return t
def cut(t, a, b, name):  # يحذف من a حتى قبل b
    if t.count(a) != 1 or b not in t[t.index(a):]: sys.exit(f'{name}: لم يُعثر على المقطع {a[:60]}')
    i = t.index(a); return t[:i] + t[t.index(b, i + len(a)):]

# ===== الواجهة =====
p = O / 'public/index.html'; p.write_text(patch(p.read_text(), [('<div id="app"></div>', '<script src="/phone.js"></script>\n  <div id="app"></div>')], 'index'))
shutil.copy(H / 'phone.js', O / 'public/phone.js')
p = O / 'public/js/pages/settings.js'; t = p.read_text()
t = cut(t, '<div class="box mb"><div class="box-h"><h3>نسخة كاملة للبرنامج</h3>', '<div class="box mb"><div class="box-h"><h3>النسخ الاحتياطي</h3>', 'full')
t = cut(t, '<div class="box mb"><div class="box-h"><h3>مجلد نسخ إضافي</h3>', '<div class="box">${table([', 'dir2')
t = cut(t, "  const fset = () => api.put('/api/system/full-backup'", "  body.querySelector('[data-now]')", 'fset')
t = cut(t, "  body.querySelector('[data-savedir]')", "  body.querySelectorAll('[data-dl]')", 'savedir')
t = cut(t, "  body.querySelector('[data-upd]').addEventListener", "  body.querySelector('[data-check]')", 'upd')
t = cut(t, '<div class="small muted">مجلد النسخ:', '</div></div>\n', 'dir')
t = patch(t, [
    ('<div class="stat"><small>منفذ البرنامج</small><b>${info.port}</b></div></div>', '</div>'),
    ("""\n      <div class="alert green"><b>الدخول من الحاسبات والجوالات بنفس الشبكة:</b><br>${info.lan.map((u) => `<span class="mono">${esc(u)}</span>`).join('<br>') || 'لا توجد شبكة'}</div></div></div>""", '</div></div>'),
    ("""\n        <button class="btn" data-upd>${icon('upload')}تحديث من ملف</button>""", ''),
    ('، أو تُثبَّت عند فتح البرنامج القادم.', '.'),
    ('محفوظة على هذه الحاسبة فقط', 'محفوظة على أجهزة محلك فقط'),
    (' يصلنا مرة واحدة أن البرنامج ثُبّت.', ''),
    ('فيصلنا رمز نسختك ورقم الإصدار فقط، دون أي شيء من بيانات المحل', 'ولا يُرسل معه أي شيء من بيانات المحل'),
    ('يأخذ البرنامج نسخة تلقائية كل يوم ويحتفظ بآخر 30 يوماً. «أخذ نسخة الآن» تحفظ نسخة وتنزّلها إلى جهازك لتحفظها بفلاش أو مكان آمن.',
     'يأخذ البرنامج نسخة تلقائية كل يوم ويحتفظ بآخر 30 يوماً، ويضع آخر 7 نسخ في مجلد «التنزيلات ⟵ نقطة البيع» (أندرويد 10 فأحدث) حتى تبقى إن حُذف التطبيق. لو ضاع الهاتف تضيع معه، فأرسل نسخة إلى جهاز آخر كل فترة. والنسخة تُسترجع هنا أو في نسخة الحاسبة.'),
    ("body: `<div class=\"empty\">يُثبَّت الإصدار ${esc(version)} ويُعاد تشغيل البرنامج…</div>` });", "body: `<div class=\"empty\">تظهر شاشة أندرويد للتثبيت: اضغط «تحديث»، ثم افتح البرنامج من جديد. الإصدار ${esc(version)}</div>` });"),
    ("    <div class=\"box mb\"><div class=\"box-h\"><h3>التحديث</h3>", '''    ${window.__lan ? `<div class="box mb" data-lan><div class="box-h"><h3>أكثر من جهاز في المحل</h3></div><div class="box-b">${window.__lan.state().far
    ? `<div class="alert blue">هذا <b>جهاز فرعي</b>. كل ما تسجله هنا يُحفظ في الجهاز الرئيسي.</div><button class="btn" data-lunlink>فك الربط</button>`
    : `<label class="chk" style="margin-bottom:.6rem"><input type="checkbox" data-lshare ${window.__lan.state().on ? 'checked' : ''}><b>هذا هو الجهاز الرئيسي</b></label>
      <div class="alert ${window.__lan.state().on ? 'green' : 'blue'}">${window.__lan.state().on ? `يعمل الآن. ثبّت البرنامج في الجهاز الثاني على نفس الواي فاي، واضغط فيه «اربطه بالجهاز الرئيسي». أبقِ هذا الجهاز مفتوحاً وعلى الشاحن.<br><span class="small">من الحاسبة: افتح في المتصفح <span class="mono" dir="ltr">http://${esc(window.__lan.state().ip)}:8686</span></span>` : 'فعّله في جهاز واحد فقط. باقي الأجهزة تتصل به، والبيانات كلها عنده.'}</div>
      ${window.__lan.state().on ? '' : '<button class="btn" data-llink>أو اربط هذا الجهاز بجهاز رئيسي آخر</button>'}`}</div></div>` : ''}
    <div class="box mb"><div class="box-h"><h3>التحديث</h3>'''),
    ("  body.querySelector('[data-newrec]').addEventListener", '''  body.querySelector('[data-lshare]')?.addEventListener('change', (e) => { const er = window.__lan.share(e.target.checked); if (er) toast(er, 'err'); system(body); });
  body.querySelector('[data-lunlink]')?.addEventListener('click', () => window.__lan.unlink());
  body.querySelector('[data-llink]')?.addEventListener('click', () => window.__lan.link());
  body.querySelector('[data-newrec]').addEventListener'''),
    ("pickFile('.db')", "pickFile('')"),
], 'settings'); p.write_text(t)
p = O / 'public/js/app.js'
p.write_text(patch(p.read_text(), [('هل ترغب بالتحديث؟ يُعاد تشغيل البرنامج خلال ثوانٍ، وبياناتك', 'هل ترغب بالتحديث؟ يُنزَّل ثم تظهر شاشة التثبيت، وبياناتك'),
    ('      <button class="btn primary">إنشاء والدخول</button>\n    </form></div></div>`;', '''      <button class="btn primary">إنشاء والدخول</button>
    </form>${window.__lan ? '<div style="margin-top:1rem;padding-top:1rem;border-top:1px solid #e2e8f0;text-align:center"><div class="small muted" style="margin-bottom:.4rem">البرنامج موجود على جهاز آخر في المحل؟</div><button class="btn" style="width:100%" data-lanlink>اربطه بالجهاز الرئيسي</button></div>' : ''}</div></div>`;
  app.querySelector('[data-lanlink]')?.addEventListener('click', () => window.__lan.link());''')], 'app'))

# ===== الخادم =====
S = A / 'server'; mods = {}; data = {}
for f in sorted(S.rglob('*')):
    rel = f.relative_to(S).as_posix()
    if not f.is_file() or rel.startswith('vendor/'): continue
    t = f.read_text()
    if rel == 'lib/updater.js': t = (H / 'updater.js').read_text()
    if rel == 'lib/backup.js': t = patch(t, [('function copyExtra(db, file) {\n', "function copyExtra(db, file) {\n  if (!path.basename(file).startsWith('lava-before-')) require('phone').publish(file); // نسخة في التنزيلات\n")], 'backup')
    if rel.endswith('.js'): mods[f'/pos/app/server/{rel}'] = t
    if not rel.endswith('.js') or rel.startswith('migrations/'): data[f'/pos/app/server/{rel}'] = t if not rel.endswith('.js') else ''
ver = json.loads((A / 'version.json').read_text())
if len(sys.argv) > 3: ver['version'] = sys.argv[3]
data['/pos/app/version.json'] = json.dumps(ver)
ARGS = 'exports,require,module,__filename,__dirname,process,Buffer,setTimeout,setInterval,fetch'
v = {'buffer': 'buffer-6.0.3', 'base64-js': 'base64-js-1.5.1', 'ieee754': 'ieee754-1.2.1', 'path-browserify': 'path-browserify-1.0.1'}
out = ['window.__MODS={'] + [f'{json.dumps("npm:"+k)}:function(exports,require,module){{var process={{cwd:function(){{return "/"}}}};{(X/d/"package/index.js").read_text()}\n}},' for k, d in v.items()]
W = X / 'node-sqlite3-wasm-0.9.0/package/dist'
out.append(f'"npm:sqlite":function(exports,require,module,__filename,__dirname,process,Buffer,WebAssembly){{{(W/"node-sqlite3-wasm.js").read_text()}\n}},')
out += [f'{json.dumps(k)}:function({ARGS}){{{t}\n}},' for k, t in mods.items()]
out.append('};\nwindow.__BUNDLE=' + json.dumps(data, ensure_ascii=False) + ';')
(O / 'srv/bundle.js').write_text('\n'.join(out))
(O / 'srv/wasm.js').write_text('window.__WASM="' + base64.b64encode((W / 'node-sqlite3-wasm.wasm').read_bytes()).decode() + '";')
shutil.copy(H / 'runtime.js', O / 'srv/runtime.js')
(O / 'srv/index.html').write_text('<!doctype html><meta charset="utf-8"><script src="wasm.js"></script><script src="bundle.js"></script><script src="runtime.js"></script>')
print('ok', sum(f.stat().st_size for f in O.rglob('*') if f.is_file()))
