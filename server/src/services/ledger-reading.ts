import { Prisma, type PrismaClient } from '@prisma/client';
import {
  inspectBillLedger,
  storedMinor,
  type IntegrityIssue,
  type PostedSummary,
} from './ledger-integrity.js';

type Tx = Prisma.TransactionClient;
const LIMIT = { lines: 500, holds: 100, allocations: 1000, receipts: 1000 } as const;
export { LIMIT as integrityReportLimits };

// Principal, not gratuity. A signed legacy amount cannot cancel another receipt and accidentally match.
// Aggregate per bill with its (orderId, status) index. No credentials, names or provider references read.
export async function readPostedSummary(
  tx: Tx,
  orderId: string,
  limit?: number,
): Promise<PostedSummary & { limitReached: boolean }> {
  const cap = limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${limit + 1}`;
  const [row] = await tx.$queryRaw<
    {
      posted: Prisma.Decimal | string;
      checked: bigint | number;
      invalidCount: Prisma.Decimal | bigint | number;
    }[]
  >(
    Prisma.sql`SELECT COALESCE(SUM(amount), 0) AS posted, COUNT(*) AS checked,
      COALESCE(SUM(CASE WHEN CAST(currency AS BINARY) <> CAST('TRY' AS BINARY)
        OR processedAt IS NULL OR amount < 0 OR tipAmount < 0 THEN 1 ELSE 0 END), 0) AS invalidCount
    FROM (SELECT amount, tipAmount, currency, processedAt FROM payments
          WHERE orderId = ${orderId} AND status = 'SUCCESS' ${cap}) receipts`,
  );
  const limitReached = Boolean(row && limit !== undefined && Number(row.checked) > limit);
  return {
    amountMinor: row && !limitReached ? storedMinor(row.posted) : null,
    evidenceOk: Boolean(row) && !limitReached && Number(row.invalidCount) === 0,
    limitReached,
  };
}

export type BillIntegrityReport = {
  state: 'ALIGNED' | 'REVIEW_REQUIRED' | 'LIMIT_REACHED';
  issues: IntegrityIssue[];
  balance: null | {
    totalCents: number | null;
    paidCents: number | null;
    remainingCents: number | null;
    postedPrincipalCents: number | null;
    reservedPrincipalCents: number | null;
  };
  checkedAt: string;
};
const limited = (): BillIntegrityReport => ({
  state: 'LIMIT_REACHED',
  issues: ['CHECK_LIMIT'],
  balance: null,
  checkedAt: new Date().toISOString(),
});

/** Single scoped, consistent, read-only snapshot. Never a gateway request, repair or promise of payment readiness. */
export async function readBillIntegrity(
  db: PrismaClient,
  restaurantId: string,
  tableId: string,
  orderId: string,
): Promise<BillIntegrityReport | null> {
  return db.$transaction(
    async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, restaurantId, session: { restaurantId, tableId, table: { restaurantId } } },
        select: {
          id: true,
          total: true,
          paidTotal: true,
          remaining: true,
          status: true,
          items: {
            orderBy: { id: 'asc' },
            take: LIMIT.lines + 1,
            select: { id: true, status: true, quantity: true, paidQuantity: true, unitPriceSnapshot: true },
          },
        },
      });
      if (!order) return null;
      if (order.items.length > LIMIT.lines) return limited();
      const holds = await tx.payment.findMany({
        where: { orderId, status: { in: ['INITIATED', 'PENDING'] } },
        take: LIMIT.holds + 1,
        orderBy: { id: 'asc' },
        select: { id: true, amount: true, tipAmount: true, currency: true, requestHash: true, type: true },
      });
      if (holds.length > LIMIT.holds) return limited();
      const allocations = holds.length
        ? await tx.paymentAllocation.findMany({
            where: { paymentId: { in: holds.map((p) => p.id) } },
            take: LIMIT.allocations + 1,
            orderBy: { id: 'asc' },
            select: { paymentId: true, orderItemId: true, quantity: true, amount: true },
          })
        : [];
      if (allocations.length > LIMIT.allocations) return limited();
      const byPayment = new Map<string, typeof allocations>();
      for (const allocation of allocations) {
        const entries = byPayment.get(allocation.paymentId) ?? [];
        entries.push(allocation);
        byPayment.set(allocation.paymentId, entries);
      }
      const posted = await readPostedSummary(tx, orderId, LIMIT.receipts);
      if (posted.limitReached) return limited();
      const s = inspectBillLedger(
        order,
        holds.map((h) => ({ ...h, allocations: byPayment.get(h.id) ?? [] })),
        posted,
      );
      return {
        state: s.issues.length ? 'REVIEW_REQUIRED' : 'ALIGNED',
        issues: s.issues,
        balance: {
          totalCents: s.total,
          paidCents: s.paid,
          remainingCents: s.remaining,
          postedPrincipalCents: posted.evidenceOk ? posted.amountMinor : null,
          reservedPrincipalCents: s.held,
        },
        checkedAt: new Date().toISOString(),
      };
    },
    { isolationLevel: 'RepeatableRead', maxWait: 5000, timeout: 10000 },
  );
}
