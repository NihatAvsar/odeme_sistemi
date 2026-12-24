import type { PrismaClient, Prisma } from '@prisma/client';
import { isCheckoutToken } from '../providers/iyzico-checkout-result.js';
import { isProviderId } from '../providers/payment-provider.interface.js';
import { dayRange } from './day-close.js';

const DAY = 86_400_000;
const pending = ['INITIATED', 'PENDING'] as const;
const invalid = (): never => { throw new RangeError('En fazla 31 günlük geçerli bir tarih aralığı ve sayfa seçin.'); };
const safeIso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

type Cursor = { from: string; to: string; asOf: string; at: string; id: string };
export function encodeReviewCursor(cursor: Cursor) { return Buffer.from(JSON.stringify(cursor)).toString('base64url'); }

export function reviewWindow(query: Record<string, unknown>, now = new Date()) {
  if (Object.keys(query).some(k => !['from', 'to', 'limit', 'cursor'].includes(k))) return invalid();
  if ((query.from === undefined) !== (query.to === undefined)) return invalid();
  const to = dayRange(query.to, now);
  const from = query.from === undefined ? dayRange(undefined, new Date(+now - 6 * DAY)) : dayRange(query.from, now);
  if (+to.end <= +from.start || +to.end - +from.start > 31 * DAY) return invalid();
  const limit = query.limit === undefined ? 20 : typeof query.limit === 'string' && /^(?:[1-9]|[1-4]\d|50)$/.test(query.limit) ? Number(query.limit) : invalid();
  let asOf = now, after: { at: Date; id: string } | undefined;
  if (query.cursor !== undefined) {
    if (typeof query.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,800}$/.test(query.cursor)) return invalid();
    let c: Cursor;
    try { c = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')); } catch { return invalid(); }
    if (!c || c.from !== from.day || c.to !== to.day || !safeIso(c.asOf) || !safeIso(c.at) || !isProviderId(c.id)) return invalid();
    if (c.asOf > now.toISOString() || +new Date(c.at) < +from.start || +new Date(c.at) >= +to.end || c.at > c.asOf) return invalid();
    asOf = new Date(c.asOf); after = { at: new Date(c.at), id: c.id };
  }
  return { from: from.day, to: to.day, start: from.start, end: to.end, asOf, limit, after };
}

type Candidate = { status: string; provider: string; isTest: boolean | null; providerRef: string | null; requestHash: string | null };
export function reviewReason(p: Candidate, configured: boolean) {
  if (!(p.status === 'INITIATED' || p.status === 'PENDING') || !p.requestHash || p.isTest !== true) return 'MANUAL_RECONCILIATION';
  if (p.status === 'INITIATED') return 'INITIALIZATION_UNKNOWN';
  if (p.provider === 'mock-stripe' || p.provider === 'mock-iyzico') return 'LOCAL_DEMO';
  if (p.provider !== 'iyzico' || !isCheckoutToken(p.providerRef)) return 'NO_RETRIEVABLE_REFERENCE';
  return configured ? 'SANDBOX_RECHECK_AVAILABLE' : 'SANDBOX_NOT_CONFIGURED';
}

export function reviewScope(restaurantId: string): Prisma.PaymentWhereInput {
  // Do not disclose another restaurant's table identifier even if legacy relation rows are inconsistent.
  return { order: { restaurantId, session: { restaurantId, table: { restaurantId } } } };
}

const pick = { id: true, type: true, status: true, amount: true, tipAmount: true, currency: true, createdAt: true,
  provider: true, providerRef: true, requestHash: true, isTest: true, order: { select: { session: { select: { table: { select: { code: true } } } } } } } as const;
const currencyLabel = (value: string) => /^[A-Z]{3}$/.test(value) ? value : 'OTHER';
const environmentLabel = (isTest: boolean | null) => isTest === true ? 'TEST' : isTest === false ? 'RECORDED' : 'UNKNOWN';
const providerLabel = (value: string) => value === 'iyzico' ? 'IYZICO' : ['mock-stripe', 'mock-iyzico'].includes(value) ? 'LOCAL_DEMO' : 'OTHER';
const cleanCode = (v: string) => v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40);

/** Totals and rows reflect the same database snapshot; neither represents bank receipts. */
export async function listPaymentReviews(db: PrismaClient, restaurantId: string, q: ReturnType<typeof reviewWindow>, configured: boolean) {
  return db.$transaction(async tx => {
    const scope: Prisma.PaymentWhereInput = { ...reviewScope(restaurantId), status: { in: [...pending] } };
    const where: Prisma.PaymentWhereInput = { ...scope, createdAt: { gte: q.start, lt: q.end, lte: q.asOf } };
    const [groups, rows, older] = await Promise.all([
      tx.payment.groupBy({ by: ['currency', 'isTest'], where, _count: { _all: true }, _sum: { amount: true, tipAmount: true },
        orderBy: [{ currency: 'asc' }, { isTest: 'desc' }] }),
      tx.payment.findMany({ where: { ...where, ...(q.after ? { OR: [
        { createdAt: { gt: q.after.at } }, { createdAt: q.after.at, id: { gt: q.after.id } },
      ] } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: pick, take: q.limit + 1 }),
      tx.payment.findFirst({ where: { ...scope, createdAt: { lt: q.start } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { createdAt: true } }),
    ]);
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    const nextCursor = rows.length > q.limit && last
      ? encodeReviewCursor({ from: q.from, to: q.to, asOf: q.asOf.toISOString(), at: last.createdAt.toISOString(), id: last.id }) : null;
    const entries = page.map(p => ({
      id: p.id, createdAt: p.createdAt.toISOString(), ageMinutes: Math.max(0, Math.floor((+q.asOf - +p.createdAt) / 60_000)),
      tableCode: cleanCode(p.order.session.table.code), provider: providerLabel(p.provider), environment: environmentLabel(p.isTest),
      status: p.status, type: p.type, currency: currencyLabel(p.currency), principal: p.amount.toFixed(2), tip: p.tipAmount.toFixed(2),
      total: p.amount.plus(p.tipAmount).toFixed(2), reason: reviewReason(p, configured),
    }));
    return { from: q.from, to: q.to, asOf: q.asOf.toISOString(), timeZone: 'Europe/Istanbul', entries, nextCursor,
      olderOpenAt: older?.createdAt.toISOString() ?? null,
      count: groups.reduce((sum, g) => sum + g._count._all, 0),
      totals: groups.map(g => ({ environment: environmentLabel(g.isTest), currency: currencyLabel(g.currency), count: g._count._all,
        total: g._sum.amount?.plus(g._sum.tipAmount ?? 0).toFixed(2) ?? '0.00' })),
      sandboxConfigured: configured };
  }, { isolationLevel: 'RepeatableRead' });
}
