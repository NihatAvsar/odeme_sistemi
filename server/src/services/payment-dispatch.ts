import type { Payment, Prisma } from '@prisma/client';
import { advanceCheckoutMetadata } from './payment-receipt-owner.js';
import { inspectBillLedger } from './ledger-integrity.js';
import { activeHolds, audit, lockOrder } from './payment-repository.js';
import { needsReview, requireOpenBill } from './payment-domain.js';
import type { PrismaClient } from '@prisma/client';

/** Old INITIATED records have no trustworthy send marker. Missing is NOT READY. */
function isObject(value: Prisma.JsonValue | undefined): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isReady(p: Payment): boolean {
  const marker = isObject(p.metadata) ? p.metadata.checkoutDispatch : undefined;
  return (
    p.status === 'INITIATED' &&
    p.providerRef === null &&
    p.requestHash !== null &&
    isObject(marker) &&
    marker.version === 1 &&
    marker.stage === 'READY'
  );
}

/** A resume after the reservation commit is safe only while nobody has claimed the network send.
 * The claim commits with its audit before the caller is allowed to contact the provider. */
export function claimDispatch(db: PrismaClient, candidate: Payment, actor?: string | null) {
  return lockOrder(db, candidate.orderId, async (tx, order) => {
    const current = await tx.payment.findUniqueOrThrow({ where: { id: candidate.id } });
    if (!isReady(current)) return { payment: current, ownsSend: false };
    if (
      order.session.status !== 'OPEN' ||
      !['AVAILABLE', 'OCCUPIED'].includes(order.session.table.status) ||
      !['OPEN', 'PARTIALLY_PAID'].includes(order.status)
    ) {
      // We know no checkout could have left under this protocol. Do not initiate a closed visit.
      const cancelled = await tx.payment.update({
        where: { id: current.id },
        data: { status: 'CANCELLED', metadata: advanceCheckoutMetadata('WITHDRAWN', current) },
      });
      await audit(tx, order, cancelled, 'payment.undispatched_cancelled', actor);
      return { payment: cancelled, ownsSend: false };
    }
    requireOpenBill(order);
    // A READY checkout can be resumed after a restart, but no provider call may leave
    // if its local bill or another reservation has since become inconsistent.
    if (inspectBillLedger(order, await activeHolds(tx, order)).issues.length) return needsReview();
    const claimed = await tx.payment.update({
      where: { id: current.id },
      data: { metadata: advanceCheckoutMetadata('CLAIMED', current) },
    });
    await audit(tx, order, claimed, 'payment.dispatch_claimed', actor);
    return { payment: claimed, ownsSend: true };
  });
}
export function dispatchUnknown(db: PrismaClient, payment: Payment, actor?: string | null) {
  return lockOrder(db, payment.orderId, async (tx, order) => {
    const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    if (current.status !== 'INITIATED' || current.providerRef !== null) return current;
    const marked = await tx.payment.update({
      where: { id: current.id },
      data: { metadata: advanceCheckoutMetadata('UNKNOWN', current) },
    });
    await audit(tx, order, marked, 'payment.dispatch_uncertain', actor);
    return marked;
  });
}
