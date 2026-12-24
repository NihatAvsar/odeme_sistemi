import type { SelectedItem } from '../types/billing';
import type { PaymentStatus, QuoteInput, PaymentInitiateInput } from '../api/payments';
export type CheckoutDraft = {
  orderId: string;
  tableId: string;
  tableLabel?: string;
  splitType: 'FULL_BILL' | 'ITEM_SPLIT' | 'AMOUNT_SPLIT';
  selectedItems?: SelectedItem[];
  amount?: number;
  payerCount?: number;
};
export type PaymentAttempt = { input: PaymentInitiateInput; tableToken: string; paymentId?: string };
const attemptPrefix = 'qr-restaurant:attempt:1:';
const receiptPrefix = 'qr-restaurant:return:1:';
const lastKey = 'qr-restaurant:last-attempt:1';
export function parseTryMinor(value: string): number | null {
  const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents <= 100_000_000 ? cents : null;
}
export function voluntaryTipMinor(
  base: number,
  enabled: boolean,
  percent: number | null,
  custom: string,
): number | null {
  if (!enabled) return 0;
  if (custom.trim()) return parseTryMinor(custom);
  if (percent === null) return 0;
  if (!Number.isSafeInteger(base) || base < 0 || ![5, 10, 15].includes(percent)) return null;
  return Math.round((base * percent) / 100);
}
export function draftQuoteInput(draft: CheckoutDraft | null): QuoteInput | null {
  if (!draft?.orderId || !draft.tableId) return null;
  if (draft.splitType === 'FULL_BILL') return { orderId: draft.orderId, type: draft.splitType };
  if (draft.splitType === 'AMOUNT_SPLIT') {
    if (
      draft.payerCount &&
      Number.isInteger(draft.payerCount) &&
      draft.payerCount >= 2 &&
      draft.payerCount <= 100
    )
      return { orderId: draft.orderId, type: draft.splitType, payerCount: draft.payerCount };
    if (draft.amount && parseTryMinor(String(draft.amount)) !== null && draft.amount > 0)
      return { orderId: draft.orderId, type: draft.splitType, amount: draft.amount };
    return null;
  }
  if (
    draft.splitType === 'ITEM_SPLIT' &&
    Array.isArray(draft.selectedItems) &&
    draft.selectedItems.length &&
    draft.selectedItems.every(
      (i) => typeof i.id === 'string' && i.id && Number.isSafeInteger(i.quantity) && i.quantity > 0,
    )
  )
    return {
      orderId: draft.orderId,
      type: draft.splitType,
      metadata: { selectedItems: draft.selectedItems },
    };
  return null;
}
export function receiptStage(status: PaymentStatus | string | undefined) {
  switch (status) {
    case 'SUCCESS':
      return 'success';
    case 'PENDING':
    case 'INITIATED':
      return 'pending';
    case 'FAILED':
    case 'CANCELLED':
      return 'failed';
    case 'REFUNDED':
      return 'refunded';
    default:
      return 'unverified';
  }
}
export function hostedCheckoutUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      (u.hostname === 'iyzipay.com' || u.hostname.endsWith('.iyzipay.com'))
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function readAttempt(orderId?: string): PaymentAttempt | null {
  try {
    const id = orderId ?? sessionStorage.getItem(lastKey);
    if (!id) return null;
    const v = JSON.parse(sessionStorage.getItem(attemptPrefix + id) ?? 'null') as PaymentAttempt | null;
    return v?.input?.orderId === id &&
      typeof v.input.idempotencyKey === 'string' &&
      typeof v.tableToken === 'string'
      ? v
      : null;
  } catch {
    return null;
  }
}
/** Must succeed before money-changing requests. Network uncertainty never generates a fresh key. */
export function saveAttempt(attempt: PaymentAttempt) {
  try {
    sessionStorage.setItem(attemptPrefix + attempt.input.orderId, JSON.stringify(attempt));
    sessionStorage.setItem(lastKey, attempt.input.orderId);
    if (attempt.paymentId)
      sessionStorage.setItem(
        receiptPrefix + attempt.paymentId,
        JSON.stringify({ tableToken: attempt.tableToken, orderId: attempt.input.orderId }),
      );
  } catch {
    throw new Error('Güvenli tekrar deneme için tarayıcınızın oturum depolamasına izin verin.');
  }
}
export function receiptReturn(paymentId: string): { tableToken: string; orderId: string } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(receiptPrefix + paymentId) ?? 'null');
    return v && typeof v.tableToken === 'string' && typeof v.orderId === 'string' ? v : null;
  } catch {
    return null;
  }
}
export function forgetAttempt(attempt: PaymentAttempt) {
  try {
    const saved = readAttempt(attempt.input.orderId);
    if (saved?.input.idempotencyKey === attempt.input.idempotencyKey)
      sessionStorage.removeItem(attemptPrefix + attempt.input.orderId);
    if (sessionStorage.getItem(lastKey) === attempt.input.orderId && !readAttempt(attempt.input.orderId))
      sessionStorage.removeItem(lastKey);
  } catch {
    /* A leftover key only repeats the same intent. */
  }
}
