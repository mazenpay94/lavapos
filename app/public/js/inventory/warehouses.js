// © 2026 Lava Tools — MIT License (see LICENSE)
// تبويب «المخازن» (أدمن): إضافة، تسمية، الافتراضي، إيقاف/تفعيل — بنفس مكونات الصفحة
import { api } from '../api.js';
import { toast } from '../ui.js';
import {
  twModal, twConfirm, btn, busy,
} from '../tw.js';
import {
  esc, ic, badge, card, emptyState,
} from './kit.js';

function nameModal(title, value, onSave) {
  const form = document.createElement('form');
  form.className = 'space-y-4';
  form.innerHTML = `<div><label class="block text-sm font-medium text-gray-700 mb-1">اسم المخزن *</label>
      <input type="text" data-name value="${esc(value || '')}" class="w-full px-3 py-2 border border-gray-300 rounded-lg" autofocus></div>
    <div class="flex justify-end gap-3 pt-4">${btn('secondary', 'md', 'إلغاء', 'data-cancel')}${btn('primary', 'md', 'حفظ', 'type="submit" data-save')}</div>`;
  const m = twModal({ title, body: form, size: 'sm' });
  form.querySelector('[data-cancel]').addEventListener('click', () => m.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = form.querySelector('[data-name]').value.trim();
    if (!name) { toast('اسم المخزن مطلوب', 'err'); return; }
    const save = form.querySelector('[data-save]');
    busy(save, true);
    try { await onSave(name); m.close(); } catch (_) { busy(save, false); }
  });
}

export async function renderWarehouses(S, box) {
  const { rows } = await api.get('/api/warehouses');
  if (S.tab !== 'warehouses') return;
  const reload = async () => { await S.reloadWarehouses(); renderWarehouses(S, box); };
  box.innerHTML = card(`<div class="flex items-center justify-between px-4 py-3 border-b border-gray-200"><h3 class="font-semibold text-gray-900">🏪 المخازن</h3>${btn('primary', 'sm', `${ic('plus', 'w-4 h-4')}مخزن جديد`, 'data-add')}</div>
    ${!rows.length ? emptyState('لا توجد مخازن') : `<div class="overflow-x-auto"><table class="w-full"><thead class="bg-gray-50 border-b border-gray-200"><tr>
      <th class="px-4 py-3 text-right text-sm font-medium text-gray-700">الاسم</th><th class="px-4 py-3 text-center text-sm font-medium text-gray-700">الافتراضي</th>
      <th class="px-4 py-3 text-center text-sm font-medium text-gray-700">الحالة</th><th class="px-4 py-3 text-center text-sm font-medium text-gray-700">إجراءات</th></tr></thead>
      <tbody class="divide-y divide-gray-100">${rows.map((w) => `<tr class="hover:bg-gray-50"><td class="px-4 py-3 text-sm font-medium text-gray-900">${esc(w.name)}</td>
        <td class="px-4 py-3 text-center">${w.is_default ? badge('رئيسي', 'success') : `<button type="button" data-def="${w.id}" class="px-2 py-1 rounded-lg text-xs font-medium bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200">اجعله رئيسياً</button>`}</td>
        <td class="px-4 py-3 text-center">${w.active ? badge('فعّال', 'success') : badge('متوقف', 'default')}</td>
        <td class="px-4 py-3 text-center"><div class="inline-flex gap-2">${btn('secondary', 'sm', `${ic('pencil', 'w-4 h-4')}تسمية`, `data-ren="${w.id}"`)}
          ${btn(w.active ? 'danger' : 'success', 'sm', w.active ? 'إيقاف' : 'تفعيل', `data-act="${w.id}" data-a="${w.active ? 0 : 1}"`)}</div></td></tr>`).join('')}</tbody></table></div>`}`, 'none');
  box.querySelector('[data-add]').addEventListener('click', () => nameModal('مخزن جديد', '', async (name) => {
    await api.post('/api/warehouses', { name });
    toast('تمت إضافة المخزن', 'ok');
    reload();
  }));
  box.querySelectorAll('[data-ren]').forEach((b) => b.addEventListener('click', () => {
    const w = rows.find((x) => x.id === Number(b.dataset.ren));
    nameModal('اسم المخزن', w.name, async (name) => { await api.put(`/api/warehouses/${w.id}`, { name }); toast('تم الحفظ', 'ok'); reload(); });
  }));
  box.querySelectorAll('[data-def]').forEach((b) => b.addEventListener('click', async () => {
    await api.put(`/api/warehouses/${b.dataset.def}`, { is_default: true });
    toast('تم تعيين المخزن الرئيسي', 'ok');
    reload();
  }));
  box.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.a === '0' && !(await twConfirm('إيقاف المخزن؟', { variant: 'danger', title: 'إيقاف المخزن', confirmText: 'إيقاف' }))) return;
    await api.put(`/api/warehouses/${b.dataset.act}`, { active: b.dataset.a === '1' });
    reload();
  }));
}
