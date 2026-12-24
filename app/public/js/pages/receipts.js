// © 2026 Lava Tools — MIT License (see LICENSE)
// استلام البضائع: صفحة مستقلة بالقائمة تعرض شاشة الاستلام من المخزون
import { render as renderInventory } from './inventory.js';

export function render(el, ctx) {
  return renderInventory(el, ctx, 'receipts');
}
