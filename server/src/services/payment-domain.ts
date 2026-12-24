import { createHash } from 'node:crypto';
import { fromMinor, MAX_MINOR, toMinor, type MoneyValue } from '../lib/money.js';
import { inspectBillLedger, storedMinor } from './ledger-integrity.js';
import type { PaymentType } from '../types/payment.js';

export class PaymentError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode = 409,
  ) {
    super(message);
  }
}
const invalid = (message: string): never => {
  throw new PaymentError('INVALID_PAYMENT_REQUEST', message, 400);
};
const unavailable = (): never => {
  throw new PaymentError('ITEMS_UNAVAILABLE', 'Seçilen kalemler artık ödenebilir değil. Masayı yenileyin.');
};
export const needsReview = (): never => {
  throw new PaymentError(
    'PAYMENT_RECONCILIATION_REQUIRED',
    'Bu adisyonun ödeme kayıtlarını kasa kontrol etmeli.',
  );
};
export type QuoteInput = {
  orderId: string;
  type: PaymentType;
  amount?: number;
  tipAmount?: number;
  payerCount?: number;
  payerName?: string;
  metadata?: Record<string, unknown>;
};
export type NormalizedRequest = {
  type: PaymentType;
  requestedMinor?: number;
  tipMinor: number;
  payerCount?: number;
  payerName: string | null;
  selections: { id: string; quantity: number }[];
};
export type BillLine = {
  id: string;
  menuItemId: string | null;
  unitPriceSnapshot: MoneyValue;
  notes: string | null;
  quantity: number;
  paidQuantity: number;
  status: string;
};
export type Bill = {
  total: MoneyValue;
  paidTotal: MoneyValue;
  remaining: MoneyValue;
  status: string;
  items: readonly BillLine[];
  session: { status: string };
};
export type Hold = {
  type: string;
  currency?: string;
  tipAmount?: MoneyValue;
  amount: MoneyValue;
  requestHash: string | null;
  allocations: readonly { orderItemId: string | null; quantity: number | null; amount: MoneyValue }[];
};
export type Allocation = { orderItemId: string; quantity: number; amountMinor: number };
export function orderItemGroupKey(line: Pick<BillLine, 'id' | 'menuItemId' | 'unitPriceSnapshot' | 'notes'>) {
  // Removing a catalog SKU does not remove its purchased portion. Do not combine unrelated
  // historic dishes into a fictional shared SKU just because both foreign keys became null.
  if (line.menuItemId === null) return 'row:' + line.id;
  return [line.menuItemId, String(line.unitPriceSnapshot), line.notes ?? ''].join('|');
}
function clientMoney(value: number): number {
  try {
    return toMinor(value);
  } catch {
    return invalid('Tutar en fazla iki ondalık basamaklı olmalı.');
  }
}
export function normalizeRequest(input: QuoteInput): NormalizedRequest {
  const raw = input.metadata?.selectedItems;
  if (raw !== undefined && (!Array.isArray(raw) || raw.length > 100))
    return invalid('Kalem seçimi geçersiz.');
  const map = new Map<string, number>();
  for (const entry of (raw ?? []) as unknown[]) {
    if (!entry || typeof entry !== 'object') return invalid('Kalem seçimi geçersiz.');
    const { id, quantity } = entry as { id?: unknown; quantity?: unknown };
    if (
      typeof id !== 'string' ||
      id.length < 1 ||
      id.length > 2048 ||
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > 10000 ||
      map.has(id)
    )
      return invalid('Her kalemi bir kez, geçerli bir adetle seçin.');
    map.set(id, quantity);
  }
  if ((input.type === 'ITEM_SPLIT') !== map.size > 0)
    return invalid('Yalnızca kalem bazlı ödemelerde en az bir ürün seçilmelidir.');
  if (
    input.payerCount !== undefined &&
    (input.type !== 'AMOUNT_SPLIT' ||
      !Number.isInteger(input.payerCount) ||
      input.payerCount < 1 ||
      input.payerCount > 100)
  )
    return invalid('Kişi sayısı geçersiz.');
  const requestedMinor = input.amount === undefined ? undefined : clientMoney(input.amount);
  const tipMinor = clientMoney(input.tipAmount ?? 0);
  if (input.type === 'TIP_ONLY' && ((requestedMinor ?? 0) !== 0 || !tipMinor))
    return invalid('Yalnız bahşişte adisyon tutarı sıfır ve bahşiş sıfırdan büyük olmalı.');
  if (input.type === 'AMOUNT_SPLIT' && !input.payerCount && !requestedMinor)
    return invalid('Serbest ödeme tutarı gerekli.');
  return {
    type: input.type,
    requestedMinor,
    tipMinor,
    payerCount: input.payerCount,
    payerName: input.payerName?.trim() || null,
    selections: [...map]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, quantity]) => ({ id, quantity })),
  };
}
const hash = (data: unknown[]) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export const paymentFingerprint = (orderId: string, r: NormalizedRequest) =>
  hash([
    'online-v1',
    orderId,
    r.type,
    r.requestedMinor ?? null,
    r.tipMinor,
    r.payerCount ?? null,
    r.payerName,
    r.selections,
  ]);
export type RegisterAmounts = {
  /** Balance the cashier reviewed before entering this tender, not the sum of cash and change. */
  expectedRemainingCents: number;
  /** Collected principal; defaults to the full displayed balance for legacy clients. */
  amountCents?: number;
  /** Already received, voluntary gratuity. Never applied to the principal. */
  tipCents?: number;
};

export function normalizeRegisterAmounts(r: RegisterAmounts) {
  const principal = r.amountCents === undefined ? r.expectedRemainingCents : r.amountCents;
  const tip = r.tipCents === undefined ? 0 : r.tipCents;
  if (
    !Number.isSafeInteger(r.expectedRemainingCents) ||
    r.expectedRemainingCents <= 0 ||
    r.expectedRemainingCents > MAX_MINOR ||
    !Number.isSafeInteger(principal) ||
    principal <= 0 ||
    principal > r.expectedRemainingCents ||
    !Number.isSafeInteger(tip) ||
    tip < 0 ||
    principal + tip > MAX_MINOR
  )
    throw new PaymentError(
      'INVALID_REGISTER_SETTLEMENT',
      'Adisyon payı pozitif olmalı, görülen bakiyeyi aşmamalı; bahşiş ayrıca belirtilir.',
      400,
    );
  return { principal, tip, full: principal === r.expectedRemainingCents };
}

export const registerFingerprint = (
  r: RegisterAmounts & { restaurantId: string; tableId: string; orderId: string; method: string },
) => {
  const { principal, tip, full } = normalizeRegisterAmounts(r);
  const scope = [r.restaurantId, r.tableId, r.orderId, r.expectedRemainingCents, r.method];
  // Old, already-posted full/no-tip receipts must still be retrievable on exact replay.
  return full && !tip ? hash(['register-v1', ...scope]) : hash(['register-v2', ...scope, principal, tip]);
};
export function requireOpenBill(bill: Bill): number {
  if (bill.session.status !== 'OPEN' || !['OPEN', 'PARTIALLY_PAID'].includes(bill.status))
    throw new PaymentError('ORDER_NOT_PAYABLE', 'Bu adisyon ödeme almaya açık değil.');
  const remaining = storedMinor(bill.remaining),
    paid = storedMinor(bill.paidTotal),
    total = storedMinor(bill.total);
  if (remaining === null || paid === null || total === null || paid + remaining !== total)
    return needsReview();
  return remaining;
}

/** Allocate the exact remaining principal across physical lines; cumulative rounding never loses the last kuruş. */
export function quoteBill(bill: Bill, active: readonly Hold[], request: NormalizedRequest) {
  const remaining = requireOpenBill(bill);
  const integrity = inspectBillLedger(bill, active);
  if (integrity.issues.length || integrity.held === null) return needsReview();
  const { held, reserved } = integrity;
  const available = remaining - held,
    allocations: Allocation[] = [];
  let principal = 0;
  if (request.type !== 'TIP_ONLY' && available <= 0)
    throw new PaymentError('BALANCE_RESERVED', 'Ödenebilir bakiye yok veya başka bir ödeme onay bekliyor.');
  if (request.type === 'FULL_BILL') {
    if (held)
      throw new PaymentError('BALANCE_RESERVED', 'Adisyonda onay bekleyen ödeme var. Sonucunu bekleyin.');
    principal = remaining;
  } else if (request.type === 'AMOUNT_SPLIT') {
    principal = request.payerCount ? Math.ceil(available / request.payerCount) : request.requestedMinor!;
    if (principal <= 0 || principal > available)
      throw new PaymentError('AMOUNT_EXCEEDS_AVAILABLE', 'Tutar ödenebilir bakiyeyi aşıyor.');
  } else if (request.type === 'ITEM_SPLIT') {
    const want = new Map(request.selections.map((s) => [s.id, s.quantity]));
    const lines = bill.items
      .filter((l) => l.status !== 'CANCELLED')
      .map((l) => {
        const qty = l.quantity - l.paidQuantity - (reserved.get(l.id) ?? 0);
        reserved.delete(l.id);
        if (!Number.isSafeInteger(qty) || qty < 0 || l.paidQuantity < 0) return needsReview();
        return { l, qty, price: BigInt(toMinor(l.unitPriceSnapshot)) };
      });
    if (reserved.size) return needsReview();
    const weight = lines.reduce((sum, { price, qty }) => sum + price * BigInt(qty), 0n);
    if (!weight) return unavailable();
    const part = (position: bigint) => (position * BigInt(available)) / weight;
    let pos = 0n;
    for (const { l, qty, price } of lines) {
      const key = orderItemGroupKey(l),
        requested = want.get(key) ?? 0,
        take = Math.min(requested, qty);
      if (take) {
        const cents = Number(part(pos + BigInt(take) * price) - part(pos));
        principal += cents;
        allocations.push({ orderItemId: l.id, quantity: take, amountMinor: cents });
        want.set(key, requested - take);
      }
      pos += BigInt(qty) * price;
    }
    if ([...want.values()].some((n) => n !== 0)) return unavailable();
    if (principal <= 0)
      throw new PaymentError('ITEMS_NO_CHARGE', 'Seçilen kalemler için ödenecek tutar sıfır.');
  }
  const total = principal + request.tipMinor;
  if (total <= 0 || !Number.isSafeInteger(total) || total > MAX_MINOR)
    return invalid('Toplam ödeme tutarı geçersiz.');
  return {
    allocations,
    quote: {
      currency: 'TRY' as const,
      amountMinor: principal,
      tipMinor: request.tipMinor,
      totalMinor: total,
      amount: Number(fromMinor(principal)),
      tipAmount: Number(fromMinor(request.tipMinor)),
      total: Number(fromMinor(total)),
    },
  };
}
export function requireAcceptedQuote(expected: number | undefined, actual: number) {
  if (expected !== actual)
    throw new PaymentError(
      'PAYMENT_QUOTE_CHANGED',
      'Ödenecek tutar değişti. Güncel tutarı kontrol edip yeniden onaylayın.',
    );
}
