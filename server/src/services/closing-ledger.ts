import { Prisma } from '@prisma/client';
import { dayRange, reportMinor, type CollectionGroup } from './day-close.js';

export const countedChannels = ['cash', 'terminal', 'online'] as const;
export type CountedChannel = (typeof countedChannels)[number];
type Channel = CountedChannel;
export const countedPredicate: Record<Channel, Prisma.Sql> = {
  cash: Prisma.sql`CAST(p.provider AS BINARY)='register-cash' AND COALESCE(p.isTest,0)=0`,
  terminal: Prisma.sql`CAST(p.provider AS BINARY)='register-terminal' AND COALESCE(p.isTest,0)=0`,
  online: Prisma.sql`CAST(p.provider AS BINARY)='iyzico' AND p.isTest IS FALSE`,
};
type PageKey = { id: string; at: Date };
type LedgerInput = {
  window: ReturnType<typeof dayRange>;
  channel: Channel;
  basis: string;
  before?: string;
};
export class LedgerRequestError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}
export function ledgerInput(query: Record<string, unknown>, basis: unknown): LedgerInput {
  const bad = () => new LedgerRequestError(400, 'Geçerli bir gün, tahsilat kanalı ve rapor seçin.');
  if (Object.keys(query).some((k) => !['day', 'channel', 'before'].includes(k))) throw bad();
  if (
    typeof query.day !== 'string' ||
    typeof query.channel !== 'string' ||
    !['cash', 'terminal', 'online'].includes(query.channel)
  )
    throw bad();
  if (typeof basis !== 'string' || !/^\d{1,16}:\d{1,16}:\d{1,16}$/.test(basis)) throw bad();
  if (
    query.before !== undefined &&
    (typeof query.before !== 'string' || !/^[a-zA-Z0-9_-]{1,72}$/.test(query.before))
  )
    throw bad();
  try {
    return {
      window: dayRange(query.day),
      channel: query.channel as Channel,
      basis,
      before: query.before,
    };
  } catch {
    throw bad();
  }
}
const pageSize = 25;

export async function closingEntries(
  tx: Prisma.TransactionClient,
  restaurant: string,
  input: LedgerInput,
) {
  const { window: w, channel, basis, before } = input;
  // This scope intentionally matches summarizeCollections' counted channels. Old mixed-scope
  // relations contribute their recorded amount but never disclose another restaurant's table label.
  const base = Prisma.sql`
    FROM payments p JOIN orders o ON o.id=p.orderId
    LEFT JOIN table_sessions s ON s.id=o.sessionId AND s.restaurantId=o.restaurantId
    LEFT JOIN tables t ON t.id=s.tableId AND t.restaurantId=o.restaurantId
    WHERE o.restaurantId=${restaurant} AND p.status='SUCCESS' AND CAST(p.currency AS BINARY)='TRY'
    AND p.processedAt >= ${w.start} AND p.processedAt < ${w.end} AND ${countedPredicate[channel]}`;
  const [sum] = await tx.$queryRaw<
    { rowsTotal: bigint; principal: Prisma.Decimal | null; tip: Prisma.Decimal | null }[]
  >`
    SELECT COUNT(*) AS rowsTotal,SUM(p.amount) AS principal,SUM(p.tipAmount) AS tip ${base}`;
  const count = Number(sum.rowsTotal);
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Geçersiz işlem adedi.');
  const principal = reportMinor(sum.principal),
    tip = reportMinor(sum.tip);
  if (!Number.isSafeInteger(principal + tip)) throw new RangeError('Brüt tutar güvenli aralığı aşıyor.');
  if ([count, principal, tip].join(':') !== basis)
    throw new LedgerRequestError(409, 'Bu kanalın toplamı değişti. Gün sonu raporunu yenileyin.');
  let cursor = Prisma.empty;
  if (before !== undefined) {
    const [anchor] = await tx.$queryRaw<
      PageKey[]
    >`SELECT p.id, p.processedAt AS at ${base} AND p.id=${before} LIMIT 1`;
    if (!anchor)
      throw new LedgerRequestError(400, 'İşlem listesinin sayfa bağlantısı geçersiz. Raporu yenileyin.');
    cursor = Prisma.sql`AND (p.processedAt < ${anchor.at} OR (p.processedAt=${anchor.at} AND p.id < ${anchor.id}))`;
  }
  const rows = await tx.$queryRaw<
    (PageKey & { tableCode: string | null; amount: Prisma.Decimal; tipAmount: Prisma.Decimal })[]
  >`
    SELECT p.id,p.processedAt AS at,t.code AS tableCode,p.amount,p.tipAmount
    ${base} ${cursor} ORDER BY p.processedAt DESC,p.id DESC LIMIT ${pageSize + 1}`;
  const page = rows.slice(0, pageSize);
  const entries = page.map((r) => {
    const principalCents = reportMinor(r.amount),
      tipCents = reportMinor(r.tipAmount);
    return {
      at: r.at.toISOString(),
      tableCode: r.tableCode?.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80) || null,
      principalCents,
      tipCents,
      grossCents: principalCents + tipCents,
    };
  });
  return {
    day: w.day,
    channel,
    count,
    principalCents: principal,
    tipCents: tip,
    grossCents: principal + tip,
    entries,
    nextCursor: rows.length > pageSize ? page[pageSize - 1].id : null,
  };
}

/** Preserve distinct raw legacy codes even on the default accent/case-insensitive DB collation. */
export async function collectionGroups(
  tx: Prisma.TransactionClient,
  restaurant: string,
  w: ReturnType<typeof dayRange>,
): Promise<CollectionGroup[]> {
  const groups = await tx.$queryRaw<
    {
      provider: string;
      currency: string;
      source: 'test' | 'recorded' | 'unknown';
      n: bigint;
      principal: Prisma.Decimal | null;
      tip: Prisma.Decimal | null;
    }[]
  >`
    SELECT MIN(p.provider) AS provider,MIN(p.currency) AS currency,
      CASE WHEN p.isTest=0 THEN 'recorded' WHEN p.isTest=1 THEN 'test' ELSE 'unknown' END AS source,
      COUNT(*) AS n,SUM(p.amount) AS principal,SUM(p.tipAmount) AS tip
    FROM orders o JOIN payments p ON p.orderId=o.id
    WHERE o.restaurantId=${restaurant} AND p.status='SUCCESS'
      AND p.processedAt>=${w.start} AND p.processedAt<${w.end}
    GROUP BY CAST(p.provider AS BINARY),CAST(p.currency AS BINARY),p.isTest`;
  return groups.map((g) => ({
    provider: g.provider,
    currency: g.currency,
    isTest: g.source === 'test' ? true : g.source === 'recorded' ? false : null,
    _count: { _all: Number(g.n) },
    _sum: { amount: g.principal, tipAmount: g.tip },
  }));
}
