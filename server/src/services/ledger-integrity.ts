import { MAX_MINOR, toMinor, type MoneyValue } from '../lib/money.js';
import type { Bill, BillLine, Hold } from './payment-domain.js';

export type IntegrityIssue =
  | 'BILL_BALANCE'
  | 'BILL_LINE'
  | 'POSTED_TOTAL'
  | 'RECEIPT_EVIDENCE'
  | 'LEGACY_HOLD'
  | 'RESERVED_TOTAL'
  | 'RESERVED_ITEMS'
  | 'CHECK_LIMIT';

export function storedMinor(value: MoneyValue | null | undefined): number | null {
  if (value == null) return null;
  try {
    return toMinor(value);
  } catch {
    return null;
  }
}

type IntegrityLine = Pick<BillLine, 'id' | 'quantity' | 'paidQuantity' | 'status' | 'unitPriceSnapshot'>;
export type IntegrityBill = Pick<Bill, 'total' | 'paidTotal' | 'remaining' | 'status'> & {
  items: readonly IntegrityLine[];
};
export type PostedSummary = { amountMinor: number | null; evidenceOk: boolean };
export const postedIssues = (paid: MoneyValue, posted: PostedSummary): IntegrityIssue[] => {
  const paidMinor = storedMinor(paid);
  const issues: IntegrityIssue[] = [];
  if (!posted.evidenceOk) issues.push('RECEIPT_EVIDENCE');
  if (paidMinor === null || posted.amountMinor === null || paidMinor !== posted.amountMinor)
    issues.push('POSTED_TOTAL');
  return issues;
};

export function inspectBillLedger(bill: IntegrityBill, holds: readonly Hold[], posted?: PostedSummary) {
  const issues = new Set<IntegrityIssue>();
  const total = storedMinor(bill.total),
    paid = storedMinor(bill.paidTotal),
    remaining = storedMinor(bill.remaining);
  if (
    total === null ||
    paid === null ||
    remaining === null ||
    paid + remaining !== total ||
    (bill.status === 'PAID' && remaining !== 0)
  )
    issues.add('BILL_BALANCE');
  if (posted) for (const issue of postedIssues(bill.paidTotal, posted)) issues.add(issue);
  const rows = new Map<string, IntegrityLine>();
  for (const line of bill.items) {
    if (line.status === 'CANCELLED') continue; // Historic voids are not purchasable or reservable.
    if (
      !line.id ||
      rows.has(line.id) ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1 ||
      !Number.isSafeInteger(line.paidQuantity) ||
      line.paidQuantity < 0 ||
      line.paidQuantity > line.quantity ||
      storedMinor(line.unitPriceSnapshot) === null ||
      (line.status === 'PAID' && line.paidQuantity !== line.quantity)
    )
      issues.add('BILL_LINE');
    rows.set(line.id, line);
  }
  let held: number | null = 0;
  const reserved = new Map<string, number>();
  for (const hold of holds) {
    if (!hold.requestHash) issues.add('LEGACY_HOLD');
    const amount = storedMinor(hold.amount);
    const tip = hold.tipAmount === undefined ? 0 : storedMinor(hold.tipAmount);
    if (
      amount === null ||
      tip === null ||
      (hold.currency !== undefined && hold.currency !== 'TRY') ||
      (amount !== null && tip !== null && amount + tip > MAX_MINOR) ||
      (hold.type === 'TIP_ONLY' ? amount !== 0 || (hold.tipAmount !== undefined && !tip) : !amount)
    ) {
      issues.add('RESERVED_TOTAL');
    }
    held =
      held === null ||
      amount === null ||
      (hold.currency !== undefined && hold.currency !== 'TRY') ||
      held + amount > MAX_MINOR
        ? null
        : held + amount;
    let allocated = 0;
    const seen = new Set<string>();
    for (const allocation of hold.allocations) {
      const id = allocation.orderItemId,
        units = allocation.quantity,
        cents = storedMinor(allocation.amount);
      if (
        !id ||
        !rows.has(id) ||
        seen.has(id) ||
        units === null ||
        !Number.isSafeInteger(units) ||
        units < 1 ||
        cents === null
      ) {
        issues.add('RESERVED_ITEMS');
        continue;
      }
      seen.add(id);
      allocated += cents;
      const count = (reserved.get(id) ?? 0) + units;
      const line = rows.get(id)!;
      if (!Number.isSafeInteger(count) || count > line.quantity - line.paidQuantity)
        issues.add('RESERVED_ITEMS');
      reserved.set(id, count);
    }
    if (
      hold.type === 'ITEM_SPLIT'
        ? !hold.allocations.length || allocated !== amount
        : hold.allocations.length > 0
    )
      issues.add('RESERVED_ITEMS');
  }
  if (held === null || (remaining !== null && held > remaining)) issues.add('RESERVED_TOTAL');
  return { issues: [...issues], total, paid, remaining, held, reserved };
}
