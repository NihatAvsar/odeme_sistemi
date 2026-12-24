import { runPeriodic } from '../lib/lifecycle.js';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { realtimeGateway } from '../lib/realtime.js';

type Tx = Prisma.TransactionClient;
const openBills = ['OPEN', 'PARTIALLY_PAID', 'PENDING_PAYMENT'] as const;
export const TABLE_RELEASE_DELAY_MS = 3 * 60 * 1000;

/** Nonlocking reads only after the physical table lock. Other seat/visit writers acquire that
 * same lock first; a sweeper never takes a visit lock or changes a guest's visit to make a seat free. */
async function activeAtTable(tx: Tx, tableId: string) {
  const visit = await tx.tableSession.findFirst({
    where: { tableId, status: 'OPEN' },
    select: { id: true },
  });
  if (visit) return true;
  // Legacy entries can have an open order/request even if their parent visit was marked closed.
  const bill = await tx.order.findFirst({
    where: { session: { tableId }, status: { in: [...openBills] } },
    select: { id: true },
  });
  if (bill) return true;
  return !!(await tx.orderRequest.findFirst({
    where: { tableSession: { tableId }, status: 'PENDING_APPROVAL' },
    select: { id: true },
  }));
}
type LockedTable = { id: string; restaurantId: string; status: string; releaseAt: Date | null };
async function lockTable(tx: Tx, id: string, restaurantId?: string) {
  const tenant = restaurantId === undefined ? Prisma.empty : Prisma.sql`AND restaurantId = ${restaurantId}`;
  const rows = await tx.$queryRaw<LockedTable[]>(
    Prisma.sql`SELECT id, restaurantId, status, releaseAt FROM tables WHERE id = ${id} ${tenant} FOR UPDATE`,
  );
  return rows[0] ?? null;
}

/** Caller holds physical table -> exact visit in the transaction that determined this visit is
 * finished. Only that visit may close. Another occupied visit or payable bill prevents CLEANING. */
export async function scheduleTableCleanup(
  tableId: string,
  sessionId: string,
  now: Date,
  tx: Tx,
): Promise<Date | null> {
  const table = await lockTable(tx, tableId);
  if (!table || !['AVAILABLE', 'OCCUPIED'].includes(table.status)) return null;
  const openBill = await tx.order.findFirst({
    where: { sessionId, status: { in: [...openBills] } },
    select: { id: true },
  });
  const pending = await tx.orderRequest.findFirst({
    where: { tableSessionId: sessionId, status: 'PENDING_APPROVAL' },
    select: { id: true },
  });
  if (openBill || pending) return null;
  const closed = await tx.tableSession.updateMany({
    where: { id: sessionId, tableId, restaurantId: table.restaurantId, status: 'OPEN' },
    data: { status: 'CLOSED', closedAt: now },
  });
  if (closed.count !== 1 || (await activeAtTable(tx, tableId))) return null;
  const releaseAt = new Date(now.getTime() + TABLE_RELEASE_DELAY_MS);
  const next = await tx.table.updateMany({
    where: { id: tableId, restaurantId: table.restaurantId, status: { in: ['AVAILABLE', 'OCCUPIED'] } },
    data: { status: 'CLEANING', releaseAt },
  });
  return next.count === 1 ? releaseAt : null;
}

async function tryRelease(
  tx: Tx,
  tableId: string,
  now: Date,
  restaurantId?: string,
): Promise<string | null> {
  const table = await lockTable(tx, tableId, restaurantId);
  if (
    !table ||
    table.status !== 'CLEANING' ||
    !table.releaseAt ||
    table.releaseAt.getTime() > now.getTime()
  )
    return null;
  if (await activeAtTable(tx, tableId)) return null;
  // The observed deadline and status must still be the ones we checked; a later cleaning cycle
  // is never released by an earlier sweeper's stale list of candidates.
  const update = await tx.table.updateMany({
    where: {
      id: table.id,
      restaurantId: table.restaurantId,
      status: 'CLEANING',
      releaseAt: table.releaseAt,
    },
    data: { status: 'AVAILABLE', releaseAt: null },
  });
  return update.count === 1 ? table.restaurantId : null;
}

/** For QR arrival under its own transaction. The caller emits only AFTER its outer transaction commits. */
export async function releaseDueTableInTransaction(
  tx: Tx,
  tableId: string,
  now: Date,
  restaurantId?: string,
): Promise<boolean> {
  return (await tryRelease(tx, tableId, now, restaurantId)) !== null;
}
export function publishTableReleased(restaurantId: string, tableId: string) {
  const event = { tableId, status: 'AVAILABLE' };
  realtimeGateway.emitToTable(tableId, 'table.updated', event);
  realtimeGateway.emitToRestaurant(restaurantId, 'table.updated', event);
}
export async function releaseTableNow(tableId: string, now = new Date(), restaurantId?: string) {
  const owner = await prisma.$transaction((tx) => tryRelease(tx, tableId, now, restaurantId), {
    isolationLevel: 'ReadCommitted',
  });
  if (!owner) return false;
  publishTableReleased(owner, tableId);
  return true;
}
export async function releaseTableIfDue(tableId: string, now = new Date(), restaurantId?: string) {
  return releaseTableNow(tableId, now, restaurantId);
}
export async function releaseDueTables(now = new Date(), restaurantId?: string) {
  let actual = 0,
    lastId: string | undefined;
  for (;;) {
    const page: { id: string; restaurantId: string }[] = await prisma.table.findMany({
      where: {
        ...(restaurantId !== undefined ? { restaurantId } : {}),
        status: 'CLEANING',
        releaseAt: { lte: now },
        ...(lastId ? { id: { gt: lastId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 100,
      select: { id: true, restaurantId: true },
    });
    for (const table of page) if (await releaseTableNow(table.id, now, table.restaurantId)) actual++;
    if (page.length < 100) return actual;
    lastId = page.at(-1)!.id;
  }
}

export function startTableReleaseSweeper() {
  return runPeriodic(30_000, () => releaseDueTables(), () => console.error('Table release sweep failed'));
}
