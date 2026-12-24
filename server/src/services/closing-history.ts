import type { Prisma } from '@prisma/client';

export const publicClosingCheck = {
  id: true,
  businessDay: true,
  createdAt: true,
  recordedByName: true,
  observation: true,
  snapshot: true,
} as const;

// Walking a dated, append-only journal must not recalculate or overwrite old observations.
const pageSize = 10;
export class InvalidHistoryCursor extends Error {}
export async function closingHistory(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  businessDay: string,
  before?: unknown,
) {
  const scope = { restaurantId, businessDay };
  let after: Prisma.DailyClosingCheckWhereInput = {};

  if (before !== undefined) {
    if (typeof before !== 'string' || !/^[a-zA-Z0-9_-]{1,72}$/.test(before))
      throw new InvalidHistoryCursor();
    const anchor = await tx.dailyClosingCheck.findFirst({
      where: { ...scope, id: before },
      select: { id: true, createdAt: true },
    });
    // A cursor from a different day/restaurant and a missing record are indistinguishable.
    if (!anchor) throw new InvalidHistoryCursor();
    after = {
      OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }],
    };
  }

  const rows = await tx.dailyClosingCheck.findMany({
    where: { ...scope, ...after },
    select: publicClosingCheck,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: pageSize + 1,
  });
  return {
    checks: rows.slice(0, pageSize),
    nextCheckCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
  };
}
