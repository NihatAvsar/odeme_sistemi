import type { Payment, PrismaClient } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { isReady, claimDispatch, dispatchUnknown } from './payment-dispatch.js';
import { checkoutMetadata, advanceCheckoutMetadata, ownsGuestReceipt } from './payment-receipt-owner.js';
import { env } from '../config/env.js';
import { fromMinor, toMinor } from '../lib/money.js';
import { incrementMetric } from '../lib/metrics.js';
import { MockPaymentProvider } from '../providers/mock-payment-provider.js';
import { IyzicoPaymentProvider, canInitializeIyzicoSandbox } from '../providers/iyzico-payment-provider.js';
import {
  ProviderInitializationDeclined,
  type PaymentProvider,
  type ProviderConfirmation,
} from '../providers/payment-provider.interface.js';
import type { PaymentInitiateInput, PaymentConfirmInput, PaymentProviderIntent } from '../types/payment.js';
import {
  PaymentError,
  normalizeRequest,
  normalizeRegisterAmounts,
  requireOpenBill,
  type RegisterAmounts,
  paymentFingerprint,
  registerFingerprint,
  quoteBill,
  requireAcceptedQuote,
  needsReview,
  type QuoteInput,
} from './payment-domain.js';
import {
  activeHolds,
  audit,
  charge,
  checkout,
  errorCode,
  lockOrder,
  outcome,
  publish,
  receipt,
  settle,
  type AuditContext,
} from './payment-repository.js';

export type GuestPaymentContext = AuditContext & { guestSessionId: string };
export type RegisterSettlement = RegisterAmounts & {
  restaurantId: string;
  actorId: string;
  tableId: string;
  orderId: string;
  method: 'CASH' | 'TERMINAL';
  idempotencyKey: string;
};
const keyConflict = () =>
  new PaymentError('IDEMPOTENCY_KEY_CONFLICT', 'Bu işlem anahtarı başka bir ödeme isteğine ait.');
const refConflict = () =>
  new PaymentError('PAYMENT_REFERENCE_MISMATCH', 'Ödeme sağlayıcı kaydı doğrulanamadı.');
const missing = () => new PaymentError('PAYMENT_NOT_FOUND', 'Ödeme bulunamadı.', 404);

export class PaymentService {
  constructor(
    private readonly db: PrismaClient = prisma,
    private readonly gateways: ReadonlyMap<string, PaymentProvider> = new Map<string, PaymentProvider>([
      ['mock-stripe', new MockPaymentProvider('mock-stripe')],
      ['mock-iyzico', new MockPaymentProvider('mock-iyzico')],
      ['iyzico', new IyzicoPaymentProvider()],
    ]),
    private readonly onlineName: string = env.paymentProvider,
  ) {}
  private gateway(name: string) {
    const provider = this.gateways.get(name);
    if (!provider || provider.name !== name || (env.isProduction && name !== 'iyzico'))
      throw new PaymentError('PAYMENT_PROVIDER_UNAVAILABLE', 'Ödeme sağlayıcısı kullanılamıyor.', 503);
    return provider;
  }
  private checkoutMode(): 'TEST' | 'LIVE' | 'DISABLED' {
    try {
      const gateway = this.gateway(this.onlineName);
      if (gateway instanceof IyzicoPaymentProvider && !canInitializeIyzicoSandbox()) return 'DISABLED';
      return gateway.isTest ? 'TEST' : 'LIVE';
    } catch {
      return 'DISABLED';
    }
  }
  async quote(input: QuoteInput) {
    const r = normalizeRequest(input);
    return lockOrder(this.db, input.orderId, async (tx, o) => ({
      ...quoteBill(o, await activeHolds(tx, o), r).quote,
      checkoutMode: this.checkoutMode(),
    }));
  }
  async initiate(input: PaymentInitiateInput, ctx: GuestPaymentContext) {
    if (!ctx?.guestSessionId)
      throw new PaymentError('GUEST_VISIT_REQUIRED', 'Masadaki QR kodunu yeniden okutun.', 401);
    const r = normalizeRequest(input),
      hash = paymentFingerprint(input.orderId, r);
    const reserved = await lockOrder(this.db, input.orderId, async (tx, o) => {
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) {
        if (
          !ownsGuestReceipt(existing, ctx.guestSessionId) ||
          (input.checkoutMode !== undefined && input.checkoutMode !== (existing.isTest ? 'TEST' : 'LIVE'))
        )
          throw keyConflict();
        if (
          existing.idempotencyKey !== input.idempotencyKey ||
          existing.orderId !== o.id ||
          existing.requestHash !== hash
        )
          throw keyConflict();
        return existing;
      }
      const mode = this.checkoutMode();
      if (mode === 'DISABLED')
        throw new PaymentError('PAYMENT_PROVIDER_UNAVAILABLE', 'Bu ortamda çevrim içi ödeme kapalı.', 503);
      if (input.checkoutMode !== mode)
        throw new PaymentError(
          'PAYMENT_MODE_CHANGED',
          'Ödeme ortamı değişti. Güncel durumu ve tutarı yeniden onaylayın.',
        );
      const gateway = this.gateway(this.onlineName);
      const { quote, allocations } = quoteBill(o, await activeHolds(tx, o), r);
      requireAcceptedQuote(r.requestedMinor, quote.amountMinor);
      const payment = await tx.payment.create({
        data: {
          orderId: o.id,
          type: input.type,
          status: 'INITIATED',
          metadata: checkoutMetadata('READY', ctx.guestSessionId),
          amount: fromMinor(quote.amountMinor),
          tipAmount: fromMinor(quote.tipMinor),
          currency: quote.currency,
          provider: gateway.name,
          isTest: gateway.isTest,
          requestHash: hash,
          idempotencyKey: input.idempotencyKey,
          payerName: r.payerName,
          payerCount: r.payerCount,
          ...(allocations.length
            ? {
                allocations: {
                  create: allocations.map((a) => ({
                    orderItemId: a.orderItemId,
                    quantity: a.quantity,
                    amount: fromMinor(a.amountMinor),
                  })),
                },
              }
            : {}),
        },
      });
      await audit(tx, o, payment, 'payment.reserved', ctx?.actorId);
      return payment;
    }).catch((e: unknown) => {
      if (errorCode(e) === 'P2002') throw keyConflict();
      throw e;
    });
    if (!isReady(reserved) || !input.checkoutMode) return checkout(reserved);
    // Keep the provider and environment originally bound to this authorization, including on recovery.
    if (reserved.provider !== this.onlineName || this.checkoutMode() === 'DISABLED')
      throw new PaymentError(
        'PAYMENT_PROVIDER_UNAVAILABLE',
        'Bu sağlayıcıyla yeni ödeme başlatma kapalı.',
        503,
      );
    const gateway = this.gateway(reserved.provider);
    if (gateway.isTest !== reserved.isTest) return needsReview();
    const claim = await claimDispatch(this.db, reserved, ctx?.actorId);
    const original = claim.payment;
    if (!claim.ownsSend) return checkout(original);
    let intent: PaymentProviderIntent;
    try {
      intent = await gateway.createPaymentIntent(charge(original));
    } catch (e) {
      if (e instanceof ProviderInitializationDeclined) {
        return checkout(
          await lockOrder(this.db, original.orderId, async (tx, o) => {
            const p = await tx.payment.findUniqueOrThrow({ where: { id: original.id } });
            if (p.status !== 'INITIATED' || p.providerRef !== null) return p;
            const failed = await tx.payment.update({
              where: { id: p.id },
              data: {
                status: 'FAILED',
                failedAt: new Date(),
                metadata: advanceCheckoutMetadata('DECLINED', p),
              },
            });
            await audit(tx, o, failed, 'payment.initialization_declined', ctx?.actorId);
            return failed;
          }),
        );
      }
      // The provider may already have created a chargeable checkout. Do NOT repeat initialize.
      incrementMetric('payment_events_total', {
        status: 'initialization_unknown',
        provider: original.provider,
      });
      return checkout(await dispatchUnknown(this.db, original, ctx?.actorId));
    }
    if (!intent.providerRef || intent.status !== 'PENDING')
      return checkout(await dispatchUnknown(this.db, original, ctx?.actorId));
    try {
      const p = await lockOrder(this.db, original.orderId, async (tx, o) => {
        const p = await tx.payment.findUniqueOrThrow({ where: { id: original.id } });
        if (p.status !== 'INITIATED' || p.providerRef !== null) return p;
        const bound = await tx.payment.update({
          where: { id: p.id },
          data: {
            providerRef: intent.providerRef,
            redirectUrl: intent.redirectUrl ?? null,
            status: 'PENDING',
            metadata: advanceCheckoutMetadata('BOUND', p),
          },
        });
        await audit(tx, o, bound, 'payment.provider_bound', ctx?.actorId);
        return bound;
      });
      return checkout(p);
    } catch (e) {
      // Token collision: never redirect either diner to an unbound form.
      if (errorCode(e) === 'P2002') return checkout(await dispatchUnknown(this.db, original, ctx?.actorId));
      throw e;
    }
  }
  async status(paymentId: string, guestSessionId: string) {
    const p = await this.db.payment.findUnique({ where: { id: paymentId } });
    if (!p || !ownsGuestReceipt(p, guestSessionId)) throw missing();
    return receipt(p);
  }
  async confirm(input: PaymentConfirmInput, ctx: GuestPaymentContext) {
    const p = await this.db.payment.findUnique({ where: { id: input.paymentId } });
    if (!p || !ownsGuestReceipt(p, ctx?.guestSessionId)) throw missing();
    if (input.providerRef !== undefined && p.providerRef !== input.providerRef) throw refConflict();
    return receipt(await this.verify(p, ctx));
  }
  async confirmProviderCallback(name: 'iyzico', providerRef: string, ctx?: AuditContext) {
    const p = await this.db.payment.findUnique({
      where: { provider_providerRef: { provider: name, providerRef } },
      include: { order: { select: { session: { select: { tableId: true } } } } },
    });
    if (!p || p.providerRef !== providerRef || p.provider !== name) throw missing();
    try {
      return { payment: receipt(await this.verify(p, ctx)), tableId: p.order.session.tableId };
    } catch (e) {
      // The browser's return is only navigation. It may still reach the neutral guest-scoped
      // receipt after a transient lookup failure; no redirect or callback asserts payment success.
      if (!(e instanceof PaymentError) || e.code !== 'PAYMENT_PROVIDER_UNCERTAIN') throw e;
      return {
        payment: receipt(await this.db.payment.findUniqueOrThrow({ where: { id: p.id } })),
        tableId: p.order.session.tableId,
      };
    }
  }
  /** Staff can retrieve an existing, tenant-bound sandbox checkout, never create or
   * manually mark one successful. A token supplied by the request is not accepted. */
  async recheckPendingForStaff(restaurantId: string, paymentId: string, ctx?: AuditContext) {
    const p = await this.db.payment.findFirst({
      where: { id: paymentId, order: { restaurantId, session: { restaurantId, table: { restaurantId } } } },
    });
    if (!p) throw missing();
    if (
      p.status !== 'PENDING' ||
      this.onlineName !== 'iyzico' ||
      p.provider !== 'iyzico' ||
      p.isTest !== true ||
      !p.requestHash ||
      !p.providerRef ||
      !/^[A-Za-z0-9_-]{8,191}$/.test(p.providerRef)
    ) {
      throw new PaymentError(
        'PAYMENT_NOT_RECHECKABLE',
        'Bu kayıtta sağlayıcıdan doğrulanabilecek bekleyen bir ödeme yok.',
      );
    }
    const result = await this.verify(p, ctx);
    return { id: result.id, status: result.status };
  }
  private async verify(p: Payment, ctx?: AuditContext): Promise<Payment> {
    if (p.status !== 'PENDING') return p; // Includes INITIATED, before its provider token was bound.
    if (!p.requestHash || !p.providerRef) return needsReview();
    let verified: ProviderConfirmation;
    try {
      verified = await this.gateway(p.provider).confirmPayment({
        ...charge(p),
        providerRef: p.providerRef,
      });
    } catch {
      // A lookup failure, mismatched proof, or transport error is not a terminal decline.
      incrementMetric('payment_events_total', { provider: p.provider, status: 'verification_unknown' });
      const current = await this.db.payment.findUniqueOrThrow({ where: { id: p.id } });
      if (current.status !== 'PENDING') return current; // Another verified callback may have posted meanwhile.
      throw new PaymentError(
        'PAYMENT_PROVIDER_UNCERTAIN',
        'Sağlayıcıdan doğrulama alınamadı. Yeni ödeme yapmayın; mevcut kaydı kontrol edin.',
        503,
      );
    }
    if (verified.providerRef !== p.providerRef) throw refConflict();
    if (verified.status === 'PENDING') return this.db.payment.findUniqueOrThrow({ where: { id: p.id } });
    const result = await lockOrder(this.db, p.orderId, async (tx, o) => {
      const current = await tx.payment.findUniqueOrThrow({ where: { id: p.id } });
      if (current.status !== 'PENDING') return outcome(o, current);
      if (
        current.providerRef !== verified.providerRef ||
        current.provider !== p.provider ||
        current.currency !== p.currency ||
        current.requestHash !== p.requestHash ||
        toMinor(current.amount) !== toMinor(p.amount) ||
        toMinor(current.tipAmount) !== toMinor(p.tipAmount)
      )
        throw refConflict();
      if (verified.status === 'FAILED') {
        const failed = await tx.payment.update({
          where: { id: p.id },
          data: { status: 'FAILED', failedAt: new Date(), redirectUrl: null },
        });
        await audit(tx, o, failed, 'payment.failed', ctx?.actorId);
        return outcome(o, failed, true);
      }
      if (verified.status !== 'SUCCESS' || !verified.providerPaymentId || !verified.providerTransactionId)
        throw refConflict();
      return settle(
        tx,
        o,
        current,
        {
          providerPaymentId: verified.providerPaymentId,
          providerTransactionId: verified.providerTransactionId,
        },
        ctx?.actorId,
      );
    }).catch((e: unknown) => {
      if (errorCode(e) === 'P2002') throw refConflict();
      throw e;
    });
    publish(result);
    return result.payment;
  }
  async cashSettleTable(input: RegisterSettlement, _ctx?: AuditContext) {
    const provider =
      input.method === 'CASH' ? 'register-cash' : input.method === 'TERMINAL' ? 'register-terminal' : null;
    if (!provider) throw new PaymentError('INVALID_REGISTER_SETTLEMENT', 'Tahsilat yöntemi geçersiz.', 400);
    const { principal, tip, full } = normalizeRegisterAmounts(input);
    const hash = registerFingerprint(input);
    const result = await lockOrder(this.db, input.orderId, async (tx, o) => {
      if (o.restaurantId !== input.restaurantId || o.session.tableId !== input.tableId)
        throw new PaymentError('ORDER_NOT_FOUND', 'Masa ve adisyon eşleşmedi.', 404);
      const existing = await tx.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) {
        if (
          existing.idempotencyKey !== input.idempotencyKey ||
          existing.orderId !== o.id ||
          existing.provider !== provider ||
          existing.requestHash !== hash ||
          existing.status !== 'SUCCESS' ||
          !existing.processedAt ||
          existing.currency !== 'TRY' ||
          existing.isTest !== false ||
          toMinor(existing.amount) !== principal ||
          toMinor(existing.tipAmount) !== tip
        )
          throw keyConflict();
        return outcome(o, existing);
      }
      // Compare the bill as actually reviewed, even when applying *less* than the remaining amount.
      // A second tab can never silently apply the same physical handover to a changed balance.
      requireAcceptedQuote(input.expectedRemainingCents, requireOpenBill(o));
      const type = full ? 'FULL_BILL' : 'AMOUNT_SPLIT';
      const { quote } = quoteBill(
        o,
        await activeHolds(tx, o),
        normalizeRequest({
          type,
          orderId: o.id,
          amount: Number(fromMinor(principal)),
          tipAmount: Number(fromMinor(tip)),
        }),
      );
      requireAcceptedQuote(principal, quote.amountMinor);
      const p = await tx.payment.create({
        data: {
          orderId: o.id,
          type,
          status: 'INITIATED',
          amount: fromMinor(quote.amountMinor),
          tipAmount: fromMinor(quote.tipMinor),
          provider,
          isTest: false,
          currency: quote.currency,
          idempotencyKey: input.idempotencyKey,
          requestHash: hash,
        },
      });
      return settle(tx, o, p, {}, input.actorId);
    }).catch((e: unknown) => {
      if (errorCode(e) === 'P2002') throw keyConflict();
      throw e;
    });
    publish(result);
    return receipt(result.payment);
  }
}
export const paymentService = new PaymentService();
