import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import type { PaymentProviderIntent } from '../types/payment.js';
import {
  ProviderInitializationDeclined, ProviderResultUncertain, validCharge,
  type PaymentProvider, type ProviderCharge, type ProviderConfirmation, type StoredCheckout,
} from './payment-provider.interface.js';

/** Offline simulator only. A deterministic reference supports restarting a local demo. */
export class MockPaymentProvider implements PaymentProvider {
  readonly isTest = true;
  constructor(readonly name: 'mock-stripe' | 'mock-iyzico' = 'mock-stripe') {}

  private reference(charge: ProviderCharge) {
    const data = [this.name, charge.paymentId, charge.orderId, charge.amountMinor, charge.currency];
    return 'demo_' + createHash('sha256').update(JSON.stringify(data)).digest('hex');
  }

  async createPaymentIntent(charge: ProviderCharge): Promise<PaymentProviderIntent> {
    if (env.isProduction || !validCharge(charge)) {
      throw new ProviderInitializationDeclined('Demo ödeme bu işlem için kullanılamaz.');
    }
    return { providerRef: this.reference(charge), status: 'PENDING' };
  }

  async confirmPayment(checkout: StoredCheckout): Promise<ProviderConfirmation> {
    if (env.isProduction || !validCharge(checkout) || checkout.providerRef !== this.reference(checkout)) {
      throw new ProviderResultUncertain();
    }
    return {
      status: 'SUCCESS', providerRef: checkout.providerRef,
      providerPaymentId: 'payment_' + checkout.providerRef, providerTransactionId: 'item_' + checkout.providerRef,
    };
  }
}
