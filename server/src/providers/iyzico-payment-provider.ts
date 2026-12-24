import { createHmac, randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import type { PaymentProviderIntent } from '../types/payment.js';
import {
  ProviderInitializationDeclined, ProviderResultUncertain, validCharge,
  type PaymentProvider, type ProviderCharge, type ProviderConfirmation, type StoredCheckout,
} from './payment-provider.interface.js';
import { isCheckoutToken, readCheckoutResult, record, verifyResponseSignature, type JsonObject } from './iyzico-checkout-result.js';

const sandboxOrigin = 'https://sandbox-api.iyzipay.com';
const initPath = '/payment/iyzipos/checkoutform/initialize/auth/ecom';
const detailPath = '/payment/iyzipos/checkoutform/auth/ecom/detail';
type Config = Pick<typeof env, 'iyzicoApiKey' | 'iyzicoSecretKey' | 'iyzicoBaseUrl' | 'iyzicoCallbackUrl'>;

export function isSandboxConfigured(config: Config = env) {
  return config.iyzicoApiKey.startsWith('sandbox-') && config.iyzicoSecretKey.startsWith('sandbox-')
    && config.iyzicoApiKey.length > 8 && config.iyzicoSecretKey.length > 8
    && (config.iyzicoBaseUrl === sandboxOrigin || config.iyzicoBaseUrl === sandboxOrigin + '/');
}

function callbackUrl(config: Config): string | null {
  try {
    const url = new URL(config.iyzicoCallbackUrl);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search
        && url.pathname === '/api/webhooks/iyzico/callback') return url.href;
  } catch { /* invalid URL */ }
  return null;
}

/** Local configuration only: does not dial the provider or prove the callback is reachable. */
export function canInitializeIyzicoSandbox(config: Config = env): boolean {
  return isSandboxConfigured(config) && callbackUrl(config) !== null;
}

function checkoutRedirect(value: unknown, token: string) {
  try {
    if (typeof value === 'string') {
      const url = new URL(value);
      const tokens = url.searchParams.getAll('token');
      const hasToken = tokens.length === 1 && tokens[0] === token;
      if (!url.username && !url.password && !url.hash && (
        (url.origin === 'https://sandbox-cpp.iyzipay.com' && url.pathname === '/' && hasToken)
        || (url.origin === sandboxOrigin && ((url.pathname === '/checkoutform/' + token && tokens.length === 0)
          || (url.pathname.startsWith('/checkoutform/') && hasToken)))
      )) return url.href;
    }
  } catch { /* not a valid hosted checkout URL */ }
  throw new ProviderResultUncertain();
}

// Only a synthetic buyer profile exists in this release: do not transmit it to a live endpoint.
// Production requires real merchant/buyer onboarding, not an environment-variable flip.
export class IyzicoPaymentProvider implements PaymentProvider {
  readonly name = 'iyzico';
  readonly isTest = true;
  constructor(private readonly config: Config = env, private readonly transport: typeof fetch = globalThis.fetch) {}

  async createPaymentIntent(charge: ProviderCharge): Promise<PaymentProviderIntent> {
    if (!validCharge(charge)) throw new ProviderInitializationDeclined('Geçersiz ödeme tutarı veya ödeme kaydı.');
    if (!isSandboxConfigured(this.config)) {
      throw new ProviderInitializationDeclined('Yalnızca yapılandırılmış iyzico test ortamında ödeme başlatılabilir.');
    }
    const callback = callbackUrl(this.config);
    if (!callback) throw new ProviderInitializationDeclined('iyzico test ortamı için dışarıdan erişilebilir bir HTTPS dönüş adresi gerekli.');
    const amount = Math.floor(charge.amountMinor / 100) + '.' + String(charge.amountMinor % 100).padStart(2, '0');
    const paymentId = charge.paymentId;
    const { httpStatus, body } = await this.post(initPath, {
      locale: 'tr', conversationId: paymentId, basketId: paymentId, price: amount, paidPrice: amount,
      currency: charge.currency, enabledInstallments: [1], paymentGroup: 'PRODUCT', callbackUrl: callback,
      buyer: {
        id: paymentId, name: 'Demo', surname: 'Kullanici', gsmNumber: '+905350000000', email: 'demo@example.com',
        identityNumber: '11111111111', registrationAddress: 'Demo adres', ip: '127.0.0.1', city: 'Istanbul', country: 'Turkey',
      },
      billingAddress: { contactName: 'Demo Kullanici', city: 'Istanbul', country: 'Turkey', address: 'Demo adres' },
      basketItems: [{ id: charge.orderId, name: 'Masa odemesi', category1: 'Restaurant', itemType: 'VIRTUAL', price: amount }],
    });
    // An explicit initialize rejection without an issued session isn't the same as a timeout after sending.
    if ((httpStatus === 200 || httpStatus === 400) && body.status === 'failure' && body.conversationId === paymentId
        && typeof body.errorCode === 'string' && /^\d{1,10}$/.test(body.errorCode) && body.token == null && body.paymentPageUrl == null) {
      throw new ProviderInitializationDeclined('iyzico ödeme formunu oluşturmayı reddetti.');
    }
    if (httpStatus !== 200 || body.status !== 'success' || body.conversationId !== paymentId || !isCheckoutToken(body.token)) {
      throw new ProviderResultUncertain();
    }
    verifyResponseSignature([paymentId, body.token], body.signature, this.config.iyzicoSecretKey);
    return { providerRef: body.token, status: 'PENDING', redirectUrl: checkoutRedirect(body.paymentPageUrl, body.token) };
  }

  async confirmPayment(checkout: StoredCheckout): Promise<ProviderConfirmation> {
    if (!validCharge(checkout) || !isCheckoutToken(checkout.providerRef) || !isSandboxConfigured(this.config)) throw new ProviderResultUncertain();
    const { httpStatus, body } = await this.post(detailPath, {
      locale: 'tr', conversationId: checkout.paymentId, token: checkout.providerRef,
    });
    if (httpStatus !== 200) throw new ProviderResultUncertain();
    return readCheckoutResult(body, checkout, this.config.iyzicoSecretKey);
  }

  private async post(path: string, payload: JsonObject) {
    const requestBody = JSON.stringify(payload);
    const randomKey = Date.now() + randomUUID();
    const signature = createHmac('sha256', this.config.iyzicoSecretKey).update(randomKey + path + requestBody).digest('hex');
    const authorization = Buffer.from('apiKey:' + this.config.iyzicoApiKey + '&randomKey:' + randomKey + '&signature:' + signature).toString('base64');
    try {
      // No redirect with payment credentials, no automatic retry of a create.
      const response = await this.transport(sandboxOrigin + path, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json', 'x-iyzi-rnd': randomKey, Authorization: 'IYZWSv2 ' + authorization },
        body: requestBody,
      });
      const body: unknown = await response.json();
      if (record(body)) return { httpStatus: response.status, body };
    } catch { /* transport, timeout or unreadable reply: outcome is unknown */ }
    // No provider echo, raw response, buyer data, checkout token or credential in error logs.
    throw new ProviderResultUncertain();
  }
}
