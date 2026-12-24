// © 2026 Lava Tools — MIT License (see LICENSE)
// الإعدادات: المحل والافتراضيات، المستخدمون والصلاحيات، النسخ الاحتياطي، النظام والتحديث
import { api } from '../api.js';
import {
  esc, icon, h, modal, toast, confirmBox, field, table, badge, pickFile, showRecovery,
} from '../ui.js';
import { boxes, boxOptions, warehouses } from '../common.js';

let S = null;

export async function render(el, ctx) {
  S = { el, ctx, tab: sessionStorage.getItem('set_tab') || 'general' };
  el.innerHTML = `<div class="page-head"><h1>الإعدادات</h1></div>
    <div class="tabs"><button class="tab" data-t="general">عام</button>
      <button class="tab" data-t="users">المستخدمون والأدوار</button><button class="tab" data-t="backup">النسخ الاحتياطي</button><button class="tab" data-t="import">استيراد بيانات قديمة</button><button class="tab" data-t="system">النظام والتحديث</button><button class="tab" data-t="audit">سجل العمليات</button></div><div data-body></div>`;
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.t; sessionStorage.setItem('set_tab', S.tab); show(); }));
  show();
}

function show() {
  S.el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('active', b.dataset.t === S.tab));
  const body = S.el.querySelector('[data-body]');
  (({
    general, users, backup, import: importOld, system, audit,
  })[S.tab] || general)(body);
}

async function saveForm(body) {
  const o = {};
  body.querySelectorAll('[data-s]').forEach((i) => { o[i.dataset.s] = i.type === 'checkbox' ? (i.checked ? '1' : '0') : i.value; });
  await api.put('/api/settings', o);
  S.ctx.state.settings = (await api.get('/api/settings')).settings;
  toast('حُفظت الإعدادات', 'ok');
}

async function general(body) {
  const st = (await api.get('/api/settings')).settings;
  const [bx, whs] = await Promise.all([boxes(true), warehouses(true)]);
  const inp = (k, label, cls = '') => field(label, `<input class="inp ${cls}" data-s="${k}" value="${esc(st[k] || '')}">`);
  body.innerHTML = `<div class="box"><div class="box-b fgrid">
    ${inp('company_name', 'اسم المحل')}${inp('company_phone', 'هاتف المحل', 'num')}${inp('company_address', 'عنوان المحل')}
    ${field('ملاحظة أسفل القائمة', `<input class="inp" data-s="invoice_note" value="${esc(st.invoice_note || '')}">`, 'wide')}
    ${inp('usd_rate', 'سعر صرف الدولار', 'num')}${field('مهلة الدين بالأيام (بعدها يُحسب الزبون متأخراً)', `<input class="inp num" data-s="credit_days" value="${esc(st.credit_days || '30')}">`)}
    ${inp('transfer_fee_per_million_iqd', 'سقف أجور الحوالة لكل مليون دينار (0 = بلا سقف)', 'num')}${inp('transfer_fee_per_10000_usd', 'سقف أجور الحوالة لكل 10,000 $ (0 = بلا سقف)', 'num')}
    ${field('المخزن الافتراضي', `<select class="sel" data-s="default_warehouse_id"><option value="">الافتراضي</option>${whs.map((w) => `<option value="${w.id}" ${String(w.id) === st.default_warehouse_id ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>`)}
    ${field('إدخال فاتورة الشراء المقترح (يمكن تغييره داخل كل فاتورة)', `<select class="sel" data-s="purchase_entry_type"><option value="confirmed_direct">إدخال مباشر للمخزن</option><option value="confirmed_pending" ${st.purchase_entry_type === 'confirmed_pending' ? 'selected' : ''}>تدقيق مخزني</option></select>`)}
    ${field('الصندوق الافتراضي', `<select class="sel" data-s="default_box_id"><option value="">الافتراضي</option>${boxOptions(bx, st.default_box_id, { withBalance: false })}</select>`)}
    ${field('صندوق نقطة البيع', `<select class="sel" data-s="pos_box_id"><option value="">الافتراضي</option>${boxOptions(bx, st.pos_box_id, { withBalance: false })}</select>`)}
    ${inp('price_markup_base', 'التسعير المقترح: إضافة ثابتة', 'num')}${inp('price_markup_pct', 'التسعير المقترح: نسبة الربح %', 'num')}
    <label class="chk"><input type="checkbox" data-s="allow_negative_stock" ${st.allow_negative_stock === '1' ? 'checked' : ''}>السماح بالبيع بالسالب في نقطة البيع والتحويل</label>
    <label class="chk"><input type="checkbox" data-s="support_line" ${st.support_line === '0' ? '' : 'checked'}>إظهار سطر «برنامج مجاني بدعم من لافا تولز» أسفل القائمة</label>
    <div class="full"><button class="btn primary" data-save>حفظ</button></div></div></div>`;
  body.querySelector('[data-save]').addEventListener('click', () => saveForm(body));
}

async function users(body) {
  const d = await api.get('/api/users');
  const permLabel = (k) => esc((d.permissions.find((x) => x.key === k) || {}).label || k);
  body.innerHTML = `<div class="box mb"><div class="box-h"><h3>الأدوار</h3><button class="btn sm primary" data-addrole>${icon('plus', 'ico-sm')}دور جديد</button></div>${table([
    { label: 'الدور', render: (r) => `<b>${esc(r.name)}</b>` },
    { label: 'الصلاحيات', render: (r) => `<span class="small">${r.perms.map(permLabel).join('، ') || '—'}</span>` },
    { label: 'المستخدمون', cls: 'n', render: (r) => d.users.filter((u) => u.role_id === r.id).length },
    { label: '', render: (r) => `<button class="btn xs" data-role="${r.id}">تعديل</button>` },
  ], d.roles, { empty: 'لا توجد أدوار' })}</div>
  <div class="box"><div class="box-h"><h3>المستخدمون</h3><button class="btn sm primary" data-add>${icon('plus', 'ico-sm')}مستخدم جديد</button></div>${table([
    { label: 'الاسم', key: 'full_name' }, { label: 'اسم الدخول', render: (u) => `<span class="mono">${esc(u.username)}</span>` },
    { label: 'الدور', render: (u) => (u.role === 'admin' ? badge('أدمن', 'purple') : u.role_name ? badge(u.role_name, 'blue') : badge('بلا دور', 'gray')) },
    { label: 'صلاحيات إضافية', render: (u) => (u.role === 'admin' ? '' : `<span class="small">${u.perms.map(permLabel).join('، ')}</span>`) },
    { label: 'الحالة', render: (u) => (u.active ? badge('فعّال', 'green') : badge('موقوف', 'red')) },
    { label: '', render: (u) => `<button class="btn xs" data-ed="${u.id}">تعديل</button>` },
  ], d.users)}</div>`;
  const roleForm = (r) => {
    const x = r || { name: '', perms: [] };
    const el = h(`<div>${field('اسم الدور', `<input class="inp" data-n value="${esc(x.name)}">`)}
      <h4 class="mt">الصلاحيات</h4><div class="fgrid">${d.permissions.map((p) => `<label class="chk"><input type="checkbox" data-perm="${p.key}" ${x.perms.includes(p.key) ? 'checked' : ''}>${esc(p.label)}</label>`).join('')}</div></div>`);
    const actions = [{
      label: 'حفظ',
      cls: 'primary',
      onClick: async () => {
        const o = { name: el.querySelector('[data-n]').value, perms: [...el.querySelectorAll('[data-perm]:checked')].map((c) => c.dataset.perm) };
        if (r) await api.put(`/api/roles/${r.id}`, o); else await api.post('/api/roles', o);
        toast('حُفظ الدور', 'ok'); users(body);
      },
    }];
    if (r) actions.push({ label: 'حذف', cls: 'danger', onClick: async () => { if (!(await confirmBox('حذف الدور؟'))) return false; await api.del(`/api/roles/${r.id}`); users(body); return true; } });
    actions.push({ label: 'إلغاء' });
    modal({ title: r ? `دور: ${r.name}` : 'دور جديد', size: 'lg', body: el, actions });
  };
  const form = (u) => {
    const x = u || { perms: [], role: 'staff', active: 1 };
    const bodyEl = h(`<div><div class="fgrid">${field('الاسم', `<input class="inp" data-f="full_name" value="${esc(x.full_name || '')}">`)}
      ${field('اسم الدخول', `<input class="inp" data-f="username" value="${esc(x.username || '')}" ${u ? 'disabled' : ''}>`)}
      ${field(u ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور', '<input class="inp" type="password" data-f="password">')}
      ${field('النوع', `<select class="sel" data-f="role"><option value="staff" ${x.role !== 'admin' ? 'selected' : ''}>موظف</option><option value="admin" ${x.role === 'admin' ? 'selected' : ''}>أدمن (كل الصلاحيات)</option></select>`)}
      ${field('الدور', `<select class="sel" data-f="role_id"><option value="">بلا دور</option>${d.roles.map((r) => `<option value="${r.id}" ${r.id === x.role_id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`)}
      ${u ? `<label class="chk"><input type="checkbox" data-f="active" ${x.active ? 'checked' : ''}>فعّال</label>` : ''}</div>
      <details class="mt"><summary class="small muted" style="cursor:pointer">صلاحيات إضافية فوق الدور (اختياري)</summary><div class="fgrid mt-s">${d.permissions.map((p) => `<label class="chk"><input type="checkbox" data-perm="${p.key}" ${x.perms.includes(p.key) ? 'checked' : ''}>${esc(p.label)}</label>`).join('')}</div></details></div>`);
    modal({
      title: u ? `تعديل ${u.full_name}` : 'مستخدم جديد',
      size: 'lg',
      body: bodyEl,
      actions: [{
        label: 'حفظ',
        cls: 'primary',
        onClick: async () => {
          const o = { perms: [...bodyEl.querySelectorAll('[data-perm]:checked')].map((c) => c.dataset.perm) };
          bodyEl.querySelectorAll('[data-f]').forEach((i) => { o[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value; });
          if (u) await api.put(`/api/users/${u.id}`, o); else await api.post('/api/users', o);
          toast('حُفظ', 'ok'); users(body);
        },
      }, { label: 'إلغاء' }],
    });
  };
  body.querySelector('[data-addrole]').addEventListener('click', () => roleForm(null));
  body.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', () => roleForm(d.roles.find((r) => r.id === Number(b.dataset.role)))));
  body.querySelector('[data-add]').addEventListener('click', () => form(null));
  body.querySelectorAll('[data-ed]').forEach((b) => b.addEventListener('click', () => form(d.users.find((u) => u.id === Number(b.dataset.ed)))));
}

async function system(body) {
  const info = await api.get('/api/system/info');
  const up = await api.get('/api/system/update/state');
  body.innerHTML = `    <div class="box mb"><div class="box-h"><h3>البرنامج</h3></div><div class="box-b">
      <div class="stats"><div class="stat blue"><small>النسخة</small><b>${esc(info.version)}</b><div class="small muted">${esc(info.build)}</div></div>
        <div class="stat"><small>منفذ البرنامج</small><b>${info.port}</b></div></div>
      <div class="alert green"><b>الدخول من الحاسبات والجوالات بنفس الشبكة:</b><br>${info.lan.map((u) => `<span class="mono">${esc(u)}</span>`).join('<br>') || 'لا توجد شبكة'}</div></div></div>
    <div class="box mb"><div class="box-h"><h3>التحديث</h3></div><div class="box-b">
      <div class="alert ${up.ready ? 'green' : 'blue'}" data-updstate>${up.ready ? `<b>النسخة ${esc(up.ready)} جاهزة.</b> اضغط «تثبيت الآن»، أو تُثبَّت عند فتح البرنامج القادم.${up.notes ? `<br>${esc(up.notes)}` : ''}`
    : 'لا يتحدّث البرنامج وحده: عند صدور نسخة جديدة يظهر لك إشعار، والقرار لك. ويمكنك ضغط «فحص التحديثات» متى شئت؛ التحديث يغيّر البرنامج فقط، والبيانات تبقى كما هي (تُؤخذ نسخة احتياطية قبل كل تحديث).'}</div>
      <div class="row">${up.ready ? `<button class="btn primary" data-inst>${icon('refresh-cw')}تثبيت الآن</button>` : `<button class="btn primary" data-check>${icon('refresh-cw')}فحص التحديثات</button>`}
        <button class="btn" data-upd>${icon('upload')}تحديث من ملف</button>
      </div></div></div>
    <div class="box mb"><div class="box-h"><h3>خصوصية البيانات</h3></div><div class="box-b">
      <div class="alert green">بيانات المحل محفوظة على هذه الحاسبة فقط، ولا يُرسل منها شيء إلى خارج المحل. ورسالة «الدعم والشكاوي» يصلنا منها ما تكتبه أنت فقط. يصلنا مرة واحدة أن البرنامج ثُبّت. لا توجد في البرنامج أي وسيلة ليدخل إليه مزوّد البرنامج أو يوقفه. ولمعرفة وجود تحديث يسأل البرنامج موقعنا مرتين يومياً، فيصلنا رمز نسختك ورقم الإصدار فقط، دون أي شيء من بيانات المحل. ويعمل البرنامج بدونه.</div>
      <div class="row"><button class="btn" data-newrec>رمز جديد لاسترجاع كلمة السر</button></div></div></div>
    <div class="box mb" data-rights><div class="box-h"><h3>حقوق البرنامج</h3></div><div class="box-b">
      <div class="alert">© 2026 لافا تولز. برنامج مجاني مفتوح المصدر برخصة MIT.</div></div></div>
    `;
  body.querySelector('[data-newrec]').addEventListener('click', () => {
    const b = h('<div><label class="fld">كلمة السر الحالية</label><input class="inp" type="password" data-p autocomplete="off"></div>');
    modal({
      title: 'رمز استرجاع جديد',
      size: 'sm',
      body: b,
      actions: [{
        label: 'إنشاء الرمز',
        cls: 'primary',
        onClick: async () => { const r = await api.post('/api/auth/recovery-code', { password: b.querySelector('[data-p]').value }); setTimeout(() => showRecovery(r.recovery_code), 100); },
      }, { label: 'إلغاء' }],
    });
  });
  body.querySelector('[data-upd]').addEventListener('click', async () => {
    const f = await pickFile('.lavaupd');
    if (!f) return;
    if (!(await confirmBox(`تثبيت التحديث «${f.name}»؟ يُعاد تشغيل البرنامج خلال ثوانٍ.`))) return;
    const r = await api.upload('/api/system/update/upload', f);
    waitRestart(r.version);
  });
  body.querySelector('[data-check]')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const before = up.last_ok;
    const r = await api.post('/api/system/update/check', {});
    if (r.ready) toast(`النسخة ${r.ready} جاهزة للتثبيت`, 'ok'); else if (r.last_ok && r.last_ok !== before) toast(`لديك أحدث نسخة ${r.current}`, 'ok'); else toast('تعذّر الفحص — لا يوجد إنترنت. البرنامج يعمل بدونه', 'warn');
    system(body);
  });
  body.querySelector('[data-inst]')?.addEventListener('click', async () => {
    const r = await api.post('/api/system/update/install', {});
    waitRestart(r.version);
  });
}

// ===== استيراد البيانات القديمة من ملف A-Z =====
async function importOld(body) {
  body.innerHTML = `<div class="box mb"><div class="box-h"><h3>استيراد من ملف A-Z القديم</h3>
      <div class="row"><button class="btn" data-tpl>${icon('download')}تنزيل قالب الرفع</button>
      <button class="btn primary" data-pick>${icon('upload')}اختيار الملف</button></div></div><div class="box-b" data-res></div></div>`;
  const res = body.querySelector('[data-res]');
  body.querySelector('[data-tpl]').addEventListener('click', () => api.download('/api/import/az/template'));
  body.querySelector('[data-pick]').addEventListener('click', async () => {
    const f = await pickFile('.xlsb,.xlsm,.xlsx,.xls');
    if (!f) return;
    res.innerHTML = `<div class="empty">جارِ قراءة «${esc(f.name)}»… قد تأخذ دقيقة للملفات الكبيرة</div>`;
    let pv;
    try { pv = await api.upload(`/api/import/az/preview?name=${encodeURIComponent(f.name)}`, f); } catch (_) { res.innerHTML = ''; return; }
    showPreview(res, pv);
  });
}

function showPreview(res, pv) {
  const s = pv.summary;
  const n = (v) => Number(v || 0).toLocaleString('en-US');
  const stat = (label, val, cls = '', sub = '') => `<div class="stat ${cls}"><small>${label}</small><b>${val}</b>${sub ? `<div class="small muted">${sub}</div>` : ''}</div>`;
  const miss = Object.entries(s.sheets).filter(([, v]) => !v).map(([k]) => k);
  res.innerHTML = `<h4>الملف: ${esc(pv.file)}</h4>
    ${miss.length ? `<div class="alert amber">أوراق غير موجودة بالملف: ${miss.join('، ')}</div>` : ''}
    <div class="stats">
      ${stat('المواد', n(s.products.total), 'blue', `جديدة ${n(s.products.new)} · تحديث ${n(s.products.update)}${s.products.conflict ? ` · تعارض ${n(s.products.conflict)}` : ''}${s.products.new_suppliers ? ` · موردون جدد ${n(s.products.new_suppliers)}` : ''}`)}
      ${stat('المخزن', `${n(s.stock.cartons)} كارتون`, 'green', `${n(s.stock.import)} مادة بقيمة ${n(s.stock.value)} د.ع`)}
      ${stat('الزبائن', n(s.customers.total), 'amber', `جدد ${n(s.customers.new)}${s.customers.fill ? ` · إكمال ${n(s.customers.fill)}` : ''} · موجودون ${n(s.customers.exists)}`)}
    </div>
    <div class="small muted mt-s">
      ${s.stock.nonpositive ? `· ${n(s.stock.nonpositive)} سطر مخزن رصيده صفر أو سالب — لا يُستورد.<br>` : ''}
      ${s.stock.has_moves ? `· ${n(s.stock.has_moves)} مادة لها حركات مخزن بالبرنامج — لا يُضاف لها رصيد.<br>` : ''}
      ${s.stock.unmatched ? `· ${n(s.stock.unmatched)} سطر مخزن بلا مادة مطابقة — لا يُستورد.<br>` : ''}
      ${s.customers.bad_phones ? `· ${n(s.customers.bad_phones)} زبون رقمه غير صحيح — لا يُستورد.<br>` : ''}
      ${s.customers.banned ? `· ${n(s.customers.banned)} زبون مكتوب عليه «منع» بالملف — يُستورد مع ملاحظة «ممنوع».<br>` : ''}
    </div>
    ${pv.samples.conflicts.length ? `<div class="alert red mt-s"><b>مواد لا تُستورد (رمزها مستعمل لمادة أخرى بالبرنامج):</b><br>${pv.samples.conflicts.map((c) => `${esc(c.code)}: ${esc(c.name)} ⟵ موجودة باسم «${esc(c.existing_name)}»`).join('<br>')}</div>` : ''}
    <div class="row mt">
      <label class="chk"><input type="checkbox" data-o="products" checked> المواد</label>
      <label class="chk"><input type="checkbox" data-o="stock" ${s.stock.import ? 'checked' : 'disabled'}> المخزن</label>
      <label class="chk"><input type="checkbox" data-o="customers" ${s.customers.new || s.customers.fill ? 'checked' : 'disabled'}> الزبائن</label>
      <button class="btn primary" data-go>استيراد</button></div>`;
  const o = (k) => res.querySelector(`[data-o="${k}"]`);
  // المخزن يحتاج المواد
  o('stock').addEventListener('change', () => { if (o('stock').checked) o('products').checked = true; });
  o('products').addEventListener('change', () => { if (!o('products').checked) o('stock').checked = false; });
  res.querySelector('[data-go]').addEventListener('click', async () => {
    const opts = { products: o('products').checked, stock: o('stock').checked, customers: o('customers').checked };
    const parts = [opts.products ? 'المواد' : '', opts.stock ? 'المخزن' : '', opts.customers ? 'الزبائن' : ''].filter(Boolean);
    if (!parts.length) { toast('اختر ما تريد استيراده', 'warn'); return; }
    if (!(await confirmBox(`استيراد ${parts.join(' و')} من «${pv.file}»؟\nتُؤخذ نسخة احتياطية قبل الاستيراد.`))) return;
    res.querySelector('[data-go]').disabled = true;
    await api.post('/api/system/backup');
    const r = await api.post('/api/import/az/commit', { token: pv.token, ...opts });
    res.innerHTML = `<div class="alert green"><b>تم الاستيراد</b><br>
      المواد: جديدة ${n(r.products_new)} · محدّثة ${n(r.products_updated)}${r.suppliers ? ` · موردون جدد ${n(r.suppliers)}` : ''}<br>
      المخزن: ${n(r.stock_cartons)} كارتون لـ${n(r.stock_lines)} مادة<br>
      الزبائن: جدد ${n(r.customers_new)}${r.customers_filled ? ` · أُكملت بياناتهم ${n(r.customers_filled)}` : ''}</div>`;
    toast('تم الاستيراد', 'ok');
  });
}

// ===== النسخ الاحتياطي =====
const BK_KIND = {
  auto: ['تلقائية يومية', 'blue'], manual: ['يدوية', 'green'], update: ['قبل تحديث', 'gray'], restore: ['قبل استرجاع', 'amber'], other: ['أخرى', 'gray'],
};
const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 2 : 1)} م.ب`;

async function backup(body) {
  const d = await api.get('/api/system/backups');
  const last = d.dir2_last;
  const F = d.full;
  const when = (x) => new Date(x).toLocaleString('en-GB', { hour12: false }).slice(0, 17);
  body.innerHTML = `<div class="box mb"><div class="box-h"><h3>نسخة كاملة للبرنامج</h3><button class="btn primary" data-fnow>${icon('download')}أخذ نسخة كاملة الآن</button></div><div class="box-b">
      <div class="alert blue">ملف واحد فيه البرنامج كله مع كل البيانات. إذا تعطلت الحاسبة: فك الملف على أي حاسبة وشغّل «تثبيت»، فيعمل بنفس الحسابات والبيانات.</div>
      <label class="chk" style="margin-bottom:.6rem"><input type="checkbox" data-fon ${F.on ? 'checked' : ''}><b>نسخة كاملة تلقائية كل يوم</b></label>
      <div class="row"><label class="small muted">الساعة</label><select class="inp" style="max-width:7rem" data-fh>${Array.from({ length: 24 }, (_, i) => `<option value="${i}" ${i === F.hour ? 'selected' : ''}>${String(i).padStart(2, '0')}:00</option>`).join('')}</select>
        <input class="inp" style="max-width:24rem" dir="ltr" placeholder="${esc(F.path)}" data-fdir value="${esc(F.dir)}"><button class="btn" data-fsave>حفظ</button></div>
      <div class="small muted mt-s">اختر مجلداً بفلاش أو قرص ثانٍ حتى تبقى النسخة لو تعطل القرص. إن كانت الحاسبة مطفأة وقت الموعد تُؤخذ عند أول تشغيل. يبقى آخر 7 نسخ يومية.</div>
      ${F.last ? `<div class="alert ${F.last.ok ? 'green' : 'red'} mt-s" data-flast>${F.last.ok ? `آخر نسخة كاملة: ${esc(when(F.last.at))} (${mb(F.last.size)})` : `تعذّر أخذ النسخة الكاملة: ${esc(F.last.error || '')}`}</div>` : ''}
      ${F.rows.length ? table([{ label: 'النسخة الكاملة', render: (b) => `<span class="mono small">${esc(b.name)}</span>` }, { label: 'النوع', render: (b) => badge(...BK_KIND[b.kind]) }, { label: 'التاريخ', render: (b) => esc(when(b.at)) }, { label: 'الحجم', cls: 'n', render: (b) => mb(b.size) }, { label: '', render: (b) => `<button class="btn xs" data-fdl="${esc(b.name)}">${icon('download', 'ico-sm')}تنزيل</button>` }], F.rows) : ''}</div></div>
    <div class="box mb"><div class="box-h"><h3>النسخ الاحتياطي</h3><div class="row">
        <button class="btn primary" data-now>${icon('download')}أخذ نسخة الآن وتنزيلها</button>
        <button class="btn" data-up>${icon('upload')}استرجاع من ملف</button></div></div><div class="box-b">
      <div class="alert blue">يأخذ البرنامج نسخة تلقائية كل يوم ويحتفظ بآخر 30 يوماً. «أخذ نسخة الآن» تحفظ نسخة وتنزّلها إلى جهازك لتحفظها بفلاش أو مكان آمن.</div>
      <div class="small muted">مجلد النسخ: <span class="mono">${esc(d.dir)}</span></div></div></div>
    <div class="box mb"><div class="box-h"><h3>مجلد نسخ إضافي</h3></div><div class="box-b">
      <div class="small muted mb-s">اختياري: كل نسخة (اليومية واليدوية) تُنسخ أيضاً إلى هذا المجلد — مثلاً فلاش أو قرص ثانٍ أو مجلد Google Drive — حتى لا تضيع البيانات لو تعطل القرص.</div>
      <div class="row"><input class="inp" style="max-width:28rem" dir="ltr" placeholder="D:\\Lava-Backup" data-dir2 value="${esc(d.dir2 || '')}">
        <button class="btn" data-savedir>حفظ</button>${d.dir2 ? '<button class="btn ghost" data-cleardir>إلغاء المجلد</button>' : ''}</div>
      ${d.dir2 && last ? `<div class="alert ${last.ok ? 'green' : 'red'} mt-s">${last.ok ? `آخر نسخة وصلت المجلد: ${esc(String(last.at).slice(0, 16).replace('T', ' '))}` : `تعذّر النسخ للمجلد الإضافي: ${esc(last.error || '')}`}</div>` : ''}
    </div></div>
    <div class="box">${table([
    { label: 'النسخة', render: (b) => `<span class="mono small">${esc(b.name)}</span>` },
    { label: 'النوع', render: (b) => badge(...(BK_KIND[b.kind] || BK_KIND.other)) },
    { label: 'التاريخ', render: (b) => esc(new Date(b.at).toLocaleString('en-GB', { hour12: false }).slice(0, 17)) },
    { label: 'الحجم', cls: 'n', render: (b) => mb(b.size) },
    { label: '', render: (b) => `<button class="btn xs" data-dl="${esc(b.name)}">${icon('download', 'ico-sm')}تنزيل</button> <button class="btn xs warn" data-rs="${esc(b.name)}">استرجاع</button>` },
  ], d.rows, { empty: 'لا توجد نسخ بعد' })}</div>`;

  const fset = () => api.put('/api/system/full-backup', { on: body.querySelector('[data-fon]').checked, hour: Number(body.querySelector('[data-fh]').value), dir: body.querySelector('[data-fdir]').value });
  body.querySelector('[data-fon]').addEventListener('change', async (e) => {
    try { await fset(); toast(e.target.checked ? 'فُعّلت النسخة الكاملة اليومية' : 'أُوقفت النسخة الكاملة اليومية', 'ok'); } catch (_) { e.target.checked = !e.target.checked; }
  });
  body.querySelector('[data-fsave]').addEventListener('click', async () => { await fset(); toast('حُفظ', 'ok'); backup(body); });
  body.querySelector('[data-fnow]').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.textContent = 'جارِ أخذ النسخة… قد تأخذ دقيقة';
    try { await api.post('/api/system/full-backup', {}); toast('أُخذت نسخة كاملة', 'ok'); } finally { if (body.isConnected) backup(body); }
  });
  body.querySelectorAll('[data-fdl]').forEach((b) => b.addEventListener('click', () => { location.href = `/api/system/full-backups/${encodeURIComponent(b.dataset.fdl)}/download`; }));
  body.querySelector('[data-now]').addEventListener('click', async () => {
    const r = await api.post('/api/system/backup');
    await api.download(`/api/system/backups/${encodeURIComponent(r.file)}/download`);
    toast(r.dir2_last && !r.dir2_last.ok ? 'أُخذت النسخة ونُزّلت، لكن تعذّر نسخها للمجلد الإضافي' : 'أُخذت النسخة ونُزّلت', r.dir2_last && !r.dir2_last.ok ? 'warn' : 'ok');
    backup(body);
  });
  body.querySelector('[data-savedir]').addEventListener('click', async () => {
    const r = await api.put('/api/system/backup-dir', { dir: body.querySelector('[data-dir2]').value });
    toast(r.dir2_last && r.dir2_last.ok ? 'حُفظ المجلد ووصلته نسخة الآن' : 'حُفظ', 'ok');
    backup(body);
  });
  const clr = body.querySelector('[data-cleardir]');
  if (clr) clr.addEventListener('click', async () => { await api.put('/api/system/backup-dir', { dir: '' }); toast('أُلغي المجلد الإضافي', 'ok'); backup(body); });
  body.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => api.download(`/api/system/backups/${encodeURIComponent(b.dataset.dl)}/download`)));
  body.querySelectorAll('[data-rs]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmBox(`استرجاع النسخة «${b.dataset.rs}»؟\nكل البيانات الحالية ستُستبدل بمحتوى هذه النسخة (تُحفظ نسخة من الوضع الحالي أولاً).\nيُعاد تشغيل البرنامج وتحتاج تسجيل الدخول من جديد.`))) return;
    const r = await api.post(`/api/system/backups/${encodeURIComponent(b.dataset.rs)}/restore`);
    waitBoot(r.boot, 'جارِ استرجاع النسخة…');
  }));
  body.querySelector('[data-up]').addEventListener('click', async () => {
    const f = await pickFile('.db');
    if (!f) return;
    if (!(await confirmBox(`استرجاع البيانات من الملف «${f.name}»؟\nكل البيانات الحالية ستُستبدل بمحتوى هذا الملف (تُحفظ نسخة من الوضع الحالي أولاً).\nيُعاد تشغيل البرنامج وتحتاج تسجيل الدخول من جديد.`))) return;
    const r = await api.upload(`/api/system/restore/upload?name=${encodeURIComponent(f.name)}`, f);
    waitBoot(r.boot, 'جارِ استرجاع النسخة…');
  });
}

// انتظار إعادة التشغيل (يتغيّر رقم الإقلاع) ثم إعادة فتح الصفحة
function waitBoot(boot, title) {
  const m = modal({ title, size: 'sm', body: '<div class="empty">يُعاد تشغيل البرنامج… لا تغلق النافذة</div>' });
  let tries = 0;
  const t = setInterval(async () => {
    tries += 1;
    try {
      const s = await fetch('/api/auth/status').then((x) => x.json());
      if (s.boot && s.boot !== boot) { clearInterval(t); m.close(); location.reload(); return; }
    } catch (_) { /* لا يزال يُعاد التشغيل */ }
    if (tries > 90) { clearInterval(t); m.close(); toast('تأخر إعادة التشغيل — أغلق البرنامج وافتحه من جديد', 'warn'); }
  }, 2000);
}

export function waitRestart(version) {
  const m = modal({ title: 'جارِ التحديث…', size: 'sm', body: `<div class="empty">يُثبَّت الإصدار ${esc(version)} ويُعاد تشغيل البرنامج…</div>` });
  let tries = 0;
  const t = setInterval(async () => {
    tries += 1;
    try {
      const s = await fetch('/api/auth/status').then((x) => x.json());
      if (s.version === version) { clearInterval(t); m.close(); location.reload(); }
    } catch (_) { /* لا يزال يُعاد التشغيل */ }
    if (tries > 60) { clearInterval(t); m.close(); toast('تأخر إعادة التشغيل — أعد فتح البرنامج', 'warn'); }
  }, 2000);
}

async function audit(body) {
  const { rows } = await api.get('/api/system/audit');
  body.innerHTML = `<div class="box">${table([
    { label: 'الوقت', render: (a) => `<span class="small">${esc(String(a.at).slice(0, 16))}</span>` }, { label: 'المستخدم', key: 'user_name' },
    { label: 'العملية', render: (a) => `<span class="mono small">${esc(a.action)}</span>` }, { label: 'التفاصيل', render: (a) => `<span class="small muted">${esc(String(a.details || '').slice(0, 160))}</span>` },
  ], rows, { empty: 'لا توجد عمليات' })}</div>`;
}
