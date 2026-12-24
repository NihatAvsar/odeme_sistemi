import type { PaymentProviderIntent } from '../types/payment.js';

/** Constructed by the service from a reserved payment, never from the HTTP body. */
export type ProviderCharge = Readonly<{
  paymentId: string;
  orderId: string;
  /** Total including voluntary tip, in integer kuruş. */
  amountMinor: number;
  currency: string;
  payerName?: string | null;
}>;

export type StoredCheckout = ProviderCharge & { readonly providerRef: string };
export type ProviderConfirmation =
  | { status: 'SUCCESS'; providerRef: string; providerPaymentId: string; providerTransactionId: string }
  | { status: 'PENDING' | 'FAILED'; providerRef: string };

/** Only for a definitive failure to create a checkout. A timeout is NOT a decline. */
export class ProviderInitializationDeclined extends Error {
  override readonly name = 'ProviderInitializationDeclined';
}

/** Keep the reservation until a trusted result can be obtained or reconciled. */
export class ProviderResultUncertain extends Error {
  override readonly name = 'ProviderResultUncertain';
  constructor() { super('Ödeme sağlayıcıdan doğrulanamadı. Tekrar ödeme yapmadan işlem durumunu kontrol edin.'); }
}

export function isProviderId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,191}$/.test(value);
}

export function validCharge(charge: ProviderCharge) {
  return isProviderId(charge.paymentId) && isProviderId(charge.orderId)
    && charge.currency === 'TRY' && Number.isSafeInteger(charge.amountMinor) && charge.amountMinor > 0;
}

export interface PaymentProvider {
  readonly name: string;
  /** Persist on the payment; sandbox/demo revenue must never look like a real bank capture. */
  readonly isTest: boolean;
  createPaymentIntent(charge: ProviderCharge): Promise<PaymentProviderIntent>;
  confirmPayment(checkout: StoredCheckout): Promise<ProviderConfirmation>;
}
