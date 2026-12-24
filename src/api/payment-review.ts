import { fetchJSON } from './client';

export type ReviewRange = { from: string; to: string };
export type ReviewEnvironment = 'TEST' | 'RECORDED' | 'UNKNOWN';
export type ReviewReason = 'MANUAL_RECONCILIATION' | 'INITIALIZATION_UNKNOWN' | 'LOCAL_DEMO'
  | 'NO_RETRIEVABLE_REFERENCE' | 'SANDBOX_RECHECK_AVAILABLE' | 'SANDBOX_NOT_CONFIGURED';
export type ReviewEntry = {
  id: string; createdAt: string; ageMinutes: number; tableCode: string; provider: 'IYZICO' | 'LOCAL_DEMO' | 'OTHER';
  environment: ReviewEnvironment; status: 'INITIATED' | 'PENDING'; type: string;
  currency: string; principal: string; tip: string; total: string; reason: ReviewReason;
};
export type ReviewQueue = ReviewRange & {
  asOf: string; timeZone: string; entries: ReviewEntry[]; nextCursor: string | null; olderOpenAt: string | null; count: number;
  totals: { environment: ReviewEnvironment; currency: string; total: string; count: number }[]; sandboxConfigured: boolean;
};
const base = '/api/admin/payment-review';
export function loadReviews(range: ReviewRange, cursor: string | null, signal: AbortSignal) {
  const q = new URLSearchParams(range);
  if (cursor) q.set('cursor', cursor);
  return fetchJSON<ReviewQueue>(base + '?' + q, { signal });
}
export function recheckReview(id: string) {
  return fetchJSON<{ id: string; status: string }>(base + '/' + encodeURIComponent(id) + '/recheck', { method: 'POST', body: '{}' });
}
