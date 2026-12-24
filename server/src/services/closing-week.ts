import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { dayRange, reportMinor } from './day-close.js';
import { countedChannels, countedPredicate, type CountedChannel } from './closing-ledger.js';

// Dates are civil calendar labels. Use UTC calendar arithmetic for the labels only,
// and dayRange for the actual Istanbul half-open payment interval.
export function closingWeekDays(endDay: unknown, now = new Date()) {
  if (typeof endDay !== 'string') throw new RangeError('Bir Türkiye rapor günü seçin.');
  dayRange(endDay, now);
  const end = Date.parse(endDay + 'T00:00:00Z');
  return Array.from({ length: 7 }, (_, index) =>
    new Date(end - index * 86_400_000).toISOString().slice(0, 10),
  ).filter((day) => day >= '2017-01-01');
}

const money = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const signed = z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const row = z.object({
  channel: z.enum(countedChannels),
  recordedCents: money,
  observedCents: money.nullable(),
  differenceCents: signed.nullable(),
});
type Basis = [number, number, number]; // number of payments, principal, tip
type ByChannel = Record<CountedChannel, Basis>;
const emptyBasis = (): ByChannel => ({ cash: [0, 0, 0], terminal: [0, 0, 0], online: [0, 0, 0] });
const bucket = z.object({
  channel: z.enum(countedChannels),
  count: money,
  principalCents: money,
  tipCents: money,
  grossCents: money,
});
const isCounted = (channel: unknown): channel is CountedChannel =>
  countedChannels.some((c) => c === channel);
function json(text: unknown): unknown {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function weekObservation(raw: unknown) {
  const parsed = z.array(row).length(3).safeParse(raw);
  if (!parsed.success || new Set(parsed.data.map((v) => v.channel)).size !== 3) return null;
  const measured: CountedChannel[] = [];
  const variances: { channel: CountedChannel; differenceCents: number }[] = [];
  for (const ch of countedChannels) {
    const item = parsed.data.find((value) => value.channel === ch)!;
    const expected = item.observedCents === null ? null : item.observedCents - item.recordedCents;
    // Never turn malformed history into a reassuring 'balanced' indicator.
    if (item.differenceCents !== expected) return null;
    if (expected !== null) {
      measured.push(ch);
      if (expected !== 0) variances.push({ channel: ch, differenceCents: expected });
    }
  }
  return { measured, variances };
}
export function changedChannels(raw: unknown, current: ByChannel) {
  if (!Array.isArray(raw)) return null;
  const counted = raw.filter((value) => value && typeof value === 'object' && isCounted(value.channel));
  const parsed = z.array(bucket).length(3).safeParse(counted);
  if (
    !parsed.success ||
    new Set(parsed.data.map((v) => v.channel)).size !== 3 ||
    parsed.data.some((v) => v.grossCents !== v.principalCents + v.tipCents)
  )
    return null;
  return countedChannels.filter((channel) => {
    const b = parsed.data.find((value) => value.channel === channel)!;
    const [n, principal, tip] = current[channel];
    return n !== b.count || principal !== b.principalCents || tip !== b.tipCents;
  });
}
type Archive = {
  day: string;
  createdAt: Date;
  differencesJson: string | null;
  bucketsJson: string | null;
};
type Current = {
  day: string;
  provider: string;
  n: bigint;
  principal: Prisma.Decimal | null;
  tip: Prisma.Decimal | null;
};
const providerChannel: Record<string, CountedChannel> = {
  'register-cash': 'cash',
  'register-terminal': 'terminal',
  iyzico: 'online',
};

/** One read snapshot, at most seven indexed latest-count lookups and one bounded aggregation.
 * The manager receives neither notes/staff identity nor individual order/payment references.
 */
export async function closingWeek(tx: Prisma.TransactionClient, restaurantId: string, endDay: string) {
  const days = closingWeekDays(endDay);
  // Each subquery returns at most one record without loading a busy restaurant's whole history.
  const latest = await tx.$queryRaw<Archive[]>(
    Prisma.join(
      days.map(
        (day) => Prisma.sql`
    (SELECT c.businessDay AS day,c.createdAt,
      CAST(JSON_EXTRACT(c.observation,'$.differences') AS CHAR) AS differencesJson,
      CAST(JSON_EXTRACT(c.snapshot,'$.buckets') AS CHAR) AS bucketsJson
     FROM daily_closing_checks c WHERE c.restaurantId=${restaurantId} AND c.businessDay=${day}
     ORDER BY c.createdAt DESC,c.id DESC LIMIT 1)`,
      ),
      ' UNION ALL ',
    ),
  );
  const current = new Map<string, ByChannel>();
  if (latest.length) {
    const { start } = dayRange(days[days.length - 1]),
      { end } = dayRange(endDay);
    const groups = await tx.$queryRaw<Current[]>`
      SELECT DATE_FORMAT(DATE_ADD(p.processedAt,INTERVAL 3 HOUR),'%Y-%m-%d') AS day,
        p.provider AS provider,COUNT(*) AS n,SUM(p.amount) AS principal,SUM(p.tipAmount) AS tip
      FROM orders o JOIN payments p ON p.orderId=o.id WHERE o.restaurantId=${restaurantId}
        AND p.status='SUCCESS' AND CAST(p.currency AS BINARY)='TRY'
        AND p.processedAt>=${start} AND p.processedAt<${end} AND
        ((${countedPredicate.cash}) OR (${countedPredicate.terminal}) OR (${countedPredicate.online}))
      GROUP BY day,p.provider`;
    for (const group of groups) {
      const byChannel = current.get(group.day) ?? emptyBasis();
      const n = Number(group.n);
      if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Geçersiz tahsilat adedi.');
      byChannel[providerChannel[group.provider]] = [
        n,
        reportMinor(group.principal),
        reportMinor(group.tip),
      ];
      current.set(group.day, byChannel);
    }
  }
  return {
    endDay,
    days: days.map((day) => {
      const check = latest.find((c) => c.day === day);
      return {
        day,
        check: check
          ? {
              createdAt: check.createdAt.toISOString(),
              observed: weekObservation(json(check.differencesJson)),
              changedChannels: changedChannels(
                json(check.bucketsJson),
                current.get(day) ?? emptyBasis(),
              ),
            }
          : null,
      };
    }),
  };
}
