import type { OrderItem } from '@prisma/client';
import { toMinor, type MoneyValue } from './money.js';
import { orderItemGroupKey } from '../services/payment-domain.js';

export type PresentedOrderItem = {
  id: string;
  groupKey: string;
  menuItemId: string | null;
  nameSnapshot: string;
  unitPriceSnapshot: string | number;
  quantity: number;
  paidQuantity: number;
  status: string;
  kitchenStatus: string;
  lineTotal: string | number;
  notes: string | null;
};

function mergeKitchenStatus(current: string, next: string) {
  const priority = ['CANCELLED', 'NEW', 'PREPARING', 'READY', 'SERVED'];
  return priority.indexOf(next) < priority.indexOf(current) ? next : current;
}

// A read-only historic correction may have a signed snapshot. It must stay visible to the
// cashier even though the payment domain will not choose it as a new positive charge.
function displayMinor(value: MoneyValue) {
  const amount = String(value);
  return amount.startsWith('-') ? -toMinor(amount.slice(1)) : toMinor(amount);
}

type DisplayLine = Pick<
  OrderItem,
  'id' | 'menuItemId' | 'nameSnapshot' | 'quantity' | 'paidQuantity' | 'status' | 'kitchenStatus' | 'notes'
> & { unitPriceSnapshot: MoneyValue; lineTotal: MoneyValue };

export function groupOrderItems(items: readonly DisplayLine[]): PresentedOrderItem[] {
  const groups = new Map<string, { row: PresentedOrderItem; totalMinor: number }>();

  for (const item of items) {
    // A financial cancellation is history, never another payable portion. The kitchen's
    // CANCELLED flag is intentionally independent: stopping preparation does not amend a bill.
    const key = item.status === 'CANCELLED' ? 'cancelled:' + item.id : orderItemGroupKey(item);
    const prior = groups.get(key);
    const cents = displayMinor(item.lineTotal);
    if (!prior) {
      groups.set(key, {
        row: {
          id: key,
          groupKey: key,
          menuItemId: item.menuItemId,
          nameSnapshot: item.nameSnapshot,
          unitPriceSnapshot: displayMinor(item.unitPriceSnapshot) / 100,
          quantity: item.quantity,
          paidQuantity: item.paidQuantity,
          status: item.status,
          kitchenStatus: item.kitchenStatus,
          lineTotal: cents / 100,
          notes: item.notes,
        },
        totalMinor: cents,
      });
      continue;
    }
    prior.totalMinor += cents;
    const row = prior.row;
    row.quantity += item.quantity;
    row.paidQuantity += item.paidQuantity;
    row.lineTotal = prior.totalMinor / 100;
    row.kitchenStatus = mergeKitchenStatus(row.kitchenStatus, item.kitchenStatus);
    row.status = row.paidQuantity >= row.quantity ? 'PAID' : row.paidQuantity > 0 ? 'PARTIALLY_PAID' : 'OPEN';
  }

  return Array.from(groups.values(), ({ row }) => row);
}
