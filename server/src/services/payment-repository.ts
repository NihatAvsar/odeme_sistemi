import { Prisma, type PrismaClient, type Payment } from '@prisma/client';
import { readPostedSummary } from './ledger-reading.js';
import { postedIssues } from './ledger-integrity.js';
import { fromMinor, toMinor } from '../lib/money.js';
import { needsReview, PaymentError, requireOpenBill } from './payment-domain.js';
import { scheduleVisitCleanupIfFinished, publishVisitCleanup } from './visit-completion.js';
import { realtimeGateway } from '../lib/realtime.js';
import { incrementMetric } from '../lib/metrics.js';

const include = {
  session: {
    select: {
      status: true,
      tableId: true,
      restaurantId: true,
      table: { select: { restaurantId: true, status: true } },
    },
  },
  items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.OrderInclude;
export type LockedOrder = Prisma.OrderGetPayload<{ include: typeof include }>;
export type Tx = Prisma.TransactionClient;
export type AuditContext = { actorId?: string | null; ip?: string | null; userAgent?: string | null };
export type Outcome = {
  payment: Payment;
  tableId: string;
  restaurantId: string;
  changed: boolean;
  cleaning: boolean;
};
export function errorCode(e: unknown) {
  return typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined;
}
export function receipt(p: Payment) {
  const amountMinor = toMinor(p.amount),
    tipMinor = toMinor(p.tipAmount);
  return {
    id: p.id,
    status: p.status,
    type: p.type,
    amount: Number(fromMinor(amountMinor)),
    tipAmount: Number(fromMinor(tipMinor)),
    total: Number(fromMinor(amountMinor + tipMinor)),
    currency: p.currency,
    provider: p.provider,
    isTest: p.isTest,
    processedAt: p.processedAt,
  };
}
export function checkout(p: Payment) {
  return {
    payment: receipt(p),
    intent: {
      status: p.status,
      ...(p.status === 'PENDING' && p.redirectUrl ? { redirectUrl: p.redirectUrl } : {}),
    },
  };
}
export function charge(p: Payment) {
  return {
    paymentId: p.id,
    orderId: p.orderId,
    amountMinor: toMinor(p.amount) + toMinor(p.tipAmount),
    currency: p.currency,
    payerName: p.payerName,
  };
}

/** No network calls in this callback: only a known-rolled-back DB transaction may retry. */
export async function lockOrder<T>(
  db: PrismaClient,
  orderId: string,
  op: (tx: Tx, order: LockedOrder) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const link = await tx.order.findUnique({
            where: { id: orderId },
            select: { sessionId: true, session: { select: { tableId: true } } },
          });
          if (!link) throw new PaymentError('ORDER_NOT_FOUND', 'Adisyon bulunamadı.', 404);
          // All table turnover, QR visits and financial writers use table -> visit -> order.
          await tx.$queryRaw`SELECT id FROM tables WHERE id = ${link.session.tableId} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM table_sessions WHERE id = ${link.sessionId} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
          const order = await tx.order.findUnique({ where: { id: orderId }, include });
          if (
            !order ||
            order.sessionId !== link.sessionId ||
            order.session.tableId !== link.session.tableId ||
            order.restaurantId !== order.session.restaurantId ||
            order.restaurantId !== order.session.table.restaurantId
          )
            return needsReview();
          return op(tx, order);
        },
        { isolationLevel: 'ReadCommitted', maxWait: 10_000, timeout: 15_000 },
      );
    } catch (e) {
      if (errorCode(e) !== 'P2034' || attempt >= 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, 7 * (attempt + 1)));
    }
  }
}
// A legacy or externally edited balance is not evidence of money received. Fail closed rather
// than offering a second charge when the order snapshot and successful receipts disagree.
export async function assertPostedPrincipal(tx: Tx, order: LockedOrder) {
  const posted = await readPostedSummary(tx, order.id);
  if (postedIssues(order.paidTotal, posted).length) return needsReview();
}

export async function activeHolds(tx: Tx, order: LockedOrder) {
  // Do not issue a new checkout/register receipt on a disabled, reserved or cleaning seat.
  // Already sent gateway results still reconcile through settle(), independently of this availability gate.
  if (!['AVAILABLE', 'OCCUPIED'].includes(order.session.table.status))
    throw new PaymentError('ORDER_NOT_PAYABLE', 'Bu masa yeni ödeme almaya açık değil.');
  await assertPostedPrincipal(tx, order);
  const orderId = order.id;
  return tx.payment.findMany({
    where: { orderId, status: { in: ['INITIATED', 'PENDING'] } },
    select: {
      amount: true,
      currency: true,
      tipAmount: true,
      type: true,
      requestHash: true,
      allocations: { select: { orderItemId: true, quantity: true, amount: true } },
    },
  });
}
export async function audit(
  tx: Tx,
  order: LockedOrder,
  payment: Payment,
  action: string,
  actor?: string | null,
) {
  // Audit and ledger commit together; never record raw customer metadata, cards or checkout tokens.
  await tx.auditLog.create({
    data: {
      restaurantId: order.restaurantId,
      actorId: actor,
      action,
      entityType: 'Payment',
      entityId: payment.id,
      payload: {
        orderId: order.id,
        tableId: order.session.tableId,
        provider: payment.provider,
        status: payment.status,
      },
    },
  });
}
export const outcome = (
  order: LockedOrder,
  payment: Payment,
  changed = false,
  cleaning = false,
): Outcome => ({
  payment,
  tableId: order.session.tableId,
  restaurantId: order.restaurantId,
  changed,
  cleaning,
});

/** Only a verified confirmation or an explicitly authorized register tender calls this under lock. */
export async function settle(
  tx: Tx,
  order: LockedOrder,
  p: Payment,
  providerIds: { providerPaymentId?: string; providerTransactionId?: string },
  actor?: string | null,
): Promise<Outcome> {
  const now = new Date(),
    amount = toMinor(p.amount),
    tip = toMinor(p.tipAmount);
  let cleaning = false;
  await assertPostedPrincipal(tx, order);
  if (p.type === 'TIP_ONLY') {
    if (amount !== 0 || tip <= 0) return needsReview(); // A pending tip may arrive after the bill has closed.
  } else {
    const remaining = requireOpenBill(order);
    if (amount <= 0 || amount > remaining) return needsReview();
    if (p.type === 'ITEM_SPLIT') {
      const rows = await tx.paymentAllocation.findMany({ where: { paymentId: p.id } });
      if (!rows.length || rows.reduce((n, a) => n + toMinor(a.amount), 0) !== amount) return needsReview();
      const lines = new Map(order.items.map((l) => [l.id, l]));
      for (const a of rows) {
        const l = a.orderItemId ? lines.get(a.orderItemId) : null;
        if (
          !l ||
          l.status === 'CANCELLED' ||
          !a.quantity ||
          a.quantity < 0 ||
          l.paidQuantity + a.quantity > l.quantity
        )
          return needsReview();
        lines.delete(l.id); // Two reservations for one physical row in the same intent are invalid.
        const next = l.paidQuantity + a.quantity;
        await tx.orderItem.update({
          where: { id: l.id },
          data: {
            paidQuantity: next,
            status: next === l.quantity ? 'PAID' : 'PARTIALLY_PAID',
            version: { increment: 1 },
          },
        });
      }
    }
    const after = remaining - amount,
      paid = after === 0;
    // Never convert a positive balance to a write-off merely because all selected products appear paid.
    await tx.order.update({
      where: { id: order.id },
      data: {
        paidTotal: fromMinor(toMinor(order.paidTotal) + amount),
        remaining: fromMinor(after),
        status: paid ? 'PAID' : 'PARTIALLY_PAID',
        closedAt: paid ? now : null,
        version: { increment: 1 },
      },
    });
    if (paid) {
      await tx.$executeRaw`UPDATE order_items SET paidQuantity = quantity, status = 'PAID', version = version + 1, updatedAt = ${now} WHERE orderId = ${order.id} AND status <> 'CANCELLED' AND (paidQuantity <> quantity OR status <> 'PAID')`;
      cleaning = await scheduleVisitCleanupIfFinished(
        tx,
        { restaurantId: order.restaurantId, sessionId: order.sessionId, tableId: order.session.tableId },
        now,
      );
    }
  }
  const payment = await tx.payment.update({
    where: { id: p.id },
    data: { status: 'SUCCESS', processedAt: now, redirectUrl: null, ...providerIds },
  });
  if (tip) await tx.tip.create({ data: { paymentId: p.id, amount: fromMinor(tip) } });
  await audit(tx, order, payment, 'payment.success', actor);
  return outcome(order, payment, true, cleaning);
}
export function publish(result: Outcome) {
  if (!result.changed) return;
  const { tableId, payment, restaurantId } = result;
  const bill = { tableId, orderId: payment.orderId };
  if (payment.status === 'SUCCESS') {
    realtimeGateway.emitToOrder(payment.orderId, 'order.updated', bill);
    realtimeGateway.emitToTable(tableId, 'order.updated', bill);
    realtimeGateway.emitToRestaurant(restaurantId, 'order.updated', bill);
  }
  realtimeGateway.emitToTable(tableId, 'payment.updated', { tableId });
  if (result.cleaning) publishVisitCleanup(restaurantId, tableId);
  incrementMetric('payment_events_total', {
    status: payment.status.toLowerCase(),
    provider: payment.provider,
    type: payment.type,
  });
}
