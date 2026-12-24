// © 2026 Lava Tools — MIT License (see LICENSE)
// فاتورة الشراء كصفحة كاملة داخل تبويبها (نفس نموذج الفاتورة، بلا نافذة تغطي الشاشة)
import { api } from '../api.js';
import { esc } from '../ui.js';
import { loadSuppliers, loadProducts } from './util.js';
import { invoiceFormModal } from './form.js';

export function createPurchaseTab() {
  let el = null;
  let ctx = null;
  let form = null;
  let editId = 0;
  const tell = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

  async function render(node, c) {
    el = node;
    ctx = c;
    form = null;
    editId = c.parts[0] === 'edit' ? Number(c.parts[1]) : 0;
    const init = c.tab.init || {};
    let inv = null;
    try {
      const [, r] = await Promise.all([loadSuppliers(), editId ? api.get(`/api/purchases/${editId}`) : null]);
      inv = r && r.invoice;
    } catch (e) {
      el.innerHTML = `<div class="alert red">تعذّر فتح الفاتورة: ${esc(e.message)}</div>`;
      return false;
    }
    el.innerHTML = `<div class="pos-root"><div class="pos-full pf-scroll"><div class="pf-page">
      <h1 class="text-lg font-bold text-gray-900">${inv && inv.is_base ? 'الفاتورة الأساسية' : inv ? `تعديل فاتورة شراء #${esc(inv.invoice_number)}` : 'فاتورة شراء جديدة'}</h1>
      <div class="pf-card" data-host></div></div></div></div>`;
    form = await invoiceFormModal({
      isAdmin: c.can('admin'),
      editInvoice: inv,
      initialSupplierId: init.supplierId || '',
      initialItems: init.rows || null,
      host: el.querySelector('[data-host]'),
      draft: c.tab.draft,
      onTitle: (sup) => c.tab.title(inv && inv.is_base ? 'الفاتورة الأساسية' : `${inv ? `تعديل شراء #${inv.invoice_number}` : 'فاتورة شراء'}${sup ? ` – ${sup}` : ''}`),
      onCancel: () => c.tab.ask(),
      onClose: () => c.tab.close(),
      onSaved: () => tell('purchase-saved', { isNew: !inv }),
      onPrinted: (id) => tell('purchase-printed', { id }),
    });
    return true;
  }

  return {
    render,
    snapshot: () => (form ? form.snapshot() : null),
    show() {
      if (!form) return;
      if (editId && !form.snapshot()) { ctx.tab.draft = null; render(el, ctx); return; } // بلا تعديل معلّق: تُفتح بآخر حالتها
      form.relayout();
      loadProducts(true).catch(() => {});
    },
  };
}
