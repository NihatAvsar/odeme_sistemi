import { createHmac, timingSafeEqual } from 'node:crypto';
import { isProviderId, ProviderResultUncertain, type ProviderConfirmation, type StoredCheckout } from './payment-provider.interface.js';

export type JsonObject = Record<string, unknown>;
export const record = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);
export const isCheckoutToken = (value: unknown): value is string => isProviderId(value) && value.length >= 8;

/** iyzico signs decimal fields without trailing fractional zeroes. Never round a different amount into a match. */
function readPrice(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') throw new ProviderResultUncertain();
  const match = /^(0|[1-9]\d{0,13})(?:\.(\d{1,18}))?$/.exec(String(value));
  if (!match) throw new ProviderResultUncertain();
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  const minor = Number(match[1]) * 100 + Number(fraction.padEnd(2, '0'));
  if (fraction.length > 2 || !Number.isSafeInteger(minor)) throw new ProviderResultUncertain();
  return { minor, canonical: fraction ? match[1] + '.' + fraction : match[1] };
}

/** Field order per the iyzico CheckoutForm spec, not the raw JSON order. */
export function verifyResponseSignature(fields: string[], signature: unknown, secret: string) {
  if (typeof signature !== 'string' || !/^[a-fA-F0-9]{64}$/.test(signature) || !secret) throw new ProviderResultUncertain();
  const expected = createHmac('sha256', secret).update(fields.join(':')).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw new ProviderResultUncertain();
}

export function readCheckoutResult(result: JsonObject, checkout: StoredCheckout, secret: string): ProviderConfirmation {
  // A failed DETAIL REQUEST is not proof that the charge failed.
  if (result.status !== 'success' || !isProviderId(result.paymentStatus) || !isProviderId(result.paymentId)
      || result.basketId !== checkout.paymentId || result.conversationId !== checkout.paymentId
      || result.token !== checkout.providerRef || result.currency !== checkout.currency) throw new ProviderResultUncertain();

  const price = readPrice(result.price);
  const paidPrice = readPrice(result.paidPrice);
  verifyResponseSignature([result.paymentStatus, result.paymentId, checkout.currency, checkout.paymentId,
    checkout.paymentId, paidPrice.canonical, price.canonical, checkout.providerRef], result.signature, secret);
  if (price.minor !== checkout.amountMinor || paidPrice.minor !== checkout.amountMinor) throw new ProviderResultUncertain();

  const providerRef = checkout.providerRef;
  if (result.paymentStatus === 'FAILURE') return { status: 'FAILED', providerRef };
  // Successful lookup (even paymentStatus=SUCCESS) is not clearance while a risk review is open.
  if (result.paymentStatus !== 'SUCCESS' || result.fraudStatus !== 1) return { status: 'PENDING', providerRef };
  if (result.phase !== 'AUTH' || result.installment !== 1 || !Array.isArray(result.itemTransactions) || result.itemTransactions.length !== 1) {
    throw new ProviderResultUncertain();
  }
  const line = result.itemTransactions[0];
  if (!record(line) || line.itemId !== checkout.orderId || !isProviderId(line.paymentTransactionId)
      || readPrice(line.price).minor !== checkout.amountMinor || readPrice(line.paidPrice).minor !== checkout.amountMinor) {
    throw new ProviderResultUncertain();
  }
  if (line.transactionStatus !== 1 && line.transactionStatus !== 2) return { status: 'PENDING', providerRef };
  // Return just the reconciliation identifiers, not the provider's complete card/PII response.
  return { status: 'SUCCESS', providerRef, providerPaymentId: result.paymentId, providerTransactionId: line.paymentTransactionId };
}
