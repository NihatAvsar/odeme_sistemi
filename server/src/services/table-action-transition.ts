import type { PrismaClient, TableActionStatus } from '@prisma/client';

const include = { table: true, session: true } as const;

/** Terminal requests are immutable. Repeating the current status is a read-only success,
 * not a new resolution that overwrites the original actor or timestamp. */
export function tableActionTransition(from: TableActionStatus, to: TableActionStatus) {
  if (from === to) return 'unchanged' as const;
  if (from === 'OPEN' && (to === 'ACKNOWLEDGED' || to === 'RESOLVED' || to === 'CANCELLED'))
    return 'advance' as const;
  if (from === 'ACKNOWLEDGED' && (to === 'RESOLVED' || to === 'CANCELLED'))
    return 'advance' as const;
  return 'conflict' as const;
}

export async function advanceTableAction(
  db: Pick<PrismaClient, 'tableAction' | '$transaction'>,
  input: { id: string; restaurantId: string; actorId: string; status: TableActionStatus },
) {
  const { id, restaurantId, actorId, status } = input;
  const existing = await db.tableAction.findUnique({ where: { id, restaurantId }, include });
  if (!existing) return { kind: 'missing' } as const;
  const decision = tableActionTransition(existing.status, status);
  if (decision === 'unchanged') return { kind: 'unchanged', action: existing } as const;
  if (decision === 'conflict') return { kind: 'conflict' } as const;
  // A conditional UPDATE returns a row count instead of relying on the
  // driver's error for a missing record. Keep the committed row read in the
  // same transaction so audit/notifications describe this particular change.
  return db.$transaction(async tx => {
    const result = await tx.tableAction.updateMany({
      where: { id, restaurantId, status: existing.status },
      data: {
        status,
        resolvedAt: status === 'RESOLVED' || status === 'CANCELLED' ? new Date() : null,
        resolvedBy: actorId,
      },
    });
    if (result.count !== 1) return { kind: 'conflict' } as const;
    const action = await tx.tableAction.findUniqueOrThrow({ where: { id, restaurantId }, include });
    return { kind: 'changed', before: existing.status, action } as const;
  });
}
