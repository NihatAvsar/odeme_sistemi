import type { Prisma } from '@prisma/client';
import { scheduleTableCleanup } from './table-release.service.js';
import { realtimeGateway } from '../lib/realtime.js';

type Visit = { restaurantId: string; sessionId: string; tableId: string };

/**
 * The caller must hold the visit row lock, in the same transaction as the final financial/kitchen decision.
 * In particular, rejecting a first basket is not a payment. A zero-price basket has no payment record;
 * its guests must still receive their food before we put the table into cleaning.
 */
export async function scheduleVisitCleanupIfFinished(
  tx: Prisma.TransactionClient,
  visit: Visit,
  now = new Date(),
) {
  const { restaurantId, sessionId, tableId } = visit;
  const stillOpen = await tx.tableSession.findFirst({
    where: {
      id: sessionId,
      restaurantId,
      tableId,
      status: 'OPEN',
      table: { status: { in: ['AVAILABLE', 'OCCUPIED'] } },
    },
    select: { id: true },
  });
  if (!stillOpen) return false;
  const anyPayable = await tx.order.count({
    where: { restaurantId, sessionId, status: { in: ['OPEN', 'PENDING_PAYMENT', 'PARTIALLY_PAID'] } },
  });
  if (anyPayable) return false;
  const anyRequests = await tx.orderRequest.count({
    where: { restaurantId, tableSessionId: sessionId, status: 'PENDING_APPROVAL' },
  });
  if (anyRequests) return false;
  const hasClosedBill = await tx.order.findFirst({
    where: { restaurantId, sessionId, status: 'PAID' },
    select: { id: true },
  });
  if (!hasClosedBill) return false;
  const complimentaryFood = await tx.orderItem.count({
    where: {
      order: { restaurantId, sessionId, status: 'PAID', total: 0 },
      kitchenStatus: { notIn: ['SERVED', 'CANCELLED'] },
    },
  });
  if (complimentaryFood) return false;
  return (await scheduleTableCleanup(tableId, sessionId, now, tx)) !== null;
}

/** Call only after commit. Do not expose guest request, receipt or provider identifiers to the entire table. */
export function publishVisitCleanup(restaurantId: string, tableId: string) {
  realtimeGateway.emitToTable(tableId, 'table.updated', { tableId, status: 'CLEANING' });
  realtimeGateway.emitToRestaurant(restaurantId, 'table.updated', { tableId, status: 'CLEANING' });
}
