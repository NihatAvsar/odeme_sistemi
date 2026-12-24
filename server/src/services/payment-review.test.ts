import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeReviewCursor, reviewReason, reviewWindow } from './payment-review.js';

const now = new Date('2026-12-21T21:10:00.000Z'); // Just after midnight in Türkiye.

test('review dates use Istanbul business days, default to seven days, and cap both range and page size', () => {
  const q = reviewWindow({}, now);
  assert.equal(q.to, '2026-12-22'); assert.equal(q.from, '2026-12-16');
  assert.equal(q.start.toISOString(), '2026-12-15T21:00:00.000Z'); assert.equal(q.limit, 20);
  assert.equal(reviewWindow({ from: '2026-11-22', to: '2026-12-22', limit: '50' }, now).limit, 50);
  for (const invalid of [{ from: '2026-11-20', to: '2026-12-22' }, { to: '2026-12-22' },
    { from: '2026-12-23', to: '2026-12-23' }, { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-12-22', to: '2026-12-21' }, { limit: '51' }, { limit: '0' }, { limit: '2.5' },
    { restaurantId: 'another-shop' }, { includeTerminal: 'true' }]) assert.throws(() => reviewWindow(invalid, now));
});

test('keyset cursors cannot broaden the restaurant/date query or skip into a future snapshot', () => {
  const base = { from: '2026-12-16', to: '2026-12-22', asOf: now.toISOString(), at: '2026-12-20T12:00:00.000Z', id: 'id_1' };
  const p = reviewWindow({ cursor: encodeReviewCursor(base) }, new Date(+now + 10_000));
  assert.equal(p.after?.id, 'id_1'); assert.equal(p.asOf.toISOString(), now.toISOString());
  for (const bad of [{ from: '2026-01-01' }, { at: '2026-12-23T00:00:00.000Z' }, { at: 'not-a-time' },
    { id: 'id 1' }, { asOf: '2027-01-01T12:00:00.000Z' }]) {
    assert.throws(() => reviewWindow({ cursor: encodeReviewCursor({ ...base, ...bad }) }, now));
  }
  for (const bad of ['?', 'e30', 'a'.repeat(801)]) assert.throws(() => reviewWindow({ cursor: bad }, now));
});

test('only a supported, already-bound sandbox payment offers a staff recheck', () => {
  const p = { isTest: true, status: 'PENDING', provider: 'iyzico', requestHash: 'record-hash', providerRef: 'storedToken' };
  assert.equal(reviewReason(p, true), 'SANDBOX_RECHECK_AVAILABLE');
  assert.equal(reviewReason(p, false), 'SANDBOX_NOT_CONFIGURED');
  assert.equal(reviewReason({ ...p, providerRef: 'bad' }, true), 'NO_RETRIEVABLE_REFERENCE');
  assert.equal(reviewReason({ ...p, status: 'INITIATED' }, true), 'INITIALIZATION_UNKNOWN');
  assert.equal(reviewReason({ ...p, provider: 'mock-iyzico' }, true), 'LOCAL_DEMO');
  for (const d of [{ isTest: null }, { isTest: false }, { requestHash: null }, { status: 'SUCCESS' }]) assert.equal(reviewReason({ ...p, ...d }, true), 'MANUAL_RECONCILIATION');
});
