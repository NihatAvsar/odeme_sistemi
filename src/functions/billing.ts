import type { BillItem, OrderTotals, SelectedItem } from '../types/billing';

export function calculateLineTotal(item: BillItem) {
  return item.unitPrice * item.quantity;
}

export function calculateOrderTotals(
  items: BillItem[],
  discount = 0,
  taxRate = 0,
): OrderTotals {
  const subtotal = items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0) / 100;
  const serviceFee = 0;
  const taxableBase = Math.max(0, subtotal - discount);
  const tax = Math.round(taxableBase * taxRate * 100) / 100;
  const total = Math.round((taxableBase + tax) * 100) / 100;

  return { subtotal, discount, serviceFee, tax, total };
}

export function calculateSelectedAmount(items: BillItem[], selected: SelectedItem[]) {
  const selectedMap = new Map(selected.map((item) => [item.id, item.quantity]));

  return items.reduce((sum, item) => {
    const qty = selectedMap.get(item.id) ?? 0;
    return sum + Math.round(item.unitPrice * 100) * Math.min(qty, Math.max(0, item.quantity - (item.paidQuantity ?? 0)));
  }, 0) / 100;
}

export function splitRemainingAmount(total: number, peopleCount: number) {
  const cents = Math.round(total * 100);
  if (!Number.isSafeInteger(peopleCount) || peopleCount <= 0 || peopleCount > 100 || !Number.isSafeInteger(cents) || cents < 0) return [];
  const base = Math.floor(cents / peopleCount), remainder = cents % peopleCount;
  return Array.from({ length: peopleCount }, (_, index) => (base + Number(index < remainder)) / 100);
}
