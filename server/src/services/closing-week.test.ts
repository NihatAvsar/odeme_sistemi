import test from 'node:test';
import assert from 'node:assert/strict';
import { changedChannels, closingWeekDays, weekObservation } from './closing-week.js';

test('weekly archive uses exact Turkish-calendar dates and clamps before the supported start', () => {
  const now = new Date('2024-03-01T21:00:01Z'); // March 2 in Istanbul
  assert.deepEqual(closingWeekDays('2024-03-02', now), [
    '2024-03-02',
    '2024-03-01',
    '2024-02-29',
    '2024-02-28',
    '2024-02-27',
    '2024-02-26',
    '2024-02-25',
  ]);
  assert.deepEqual(closingWeekDays('2017-01-01', now), ['2017-01-01']);
  for (const bad of ['2024-02-30', '2024-03-03', '2016-12-31', undefined, {}, ['2024-03-02']])
    assert.throws(() => closingWeekDays(bad, now));
});

test('historical weekly checks never net signed variances or guess at malformed evidence', () => {
  const lines = [
    { channel: 'cash', recordedCents: 100, observedCents: 0, differenceCents: -100 },
    { channel: 'terminal', recordedCents: 0, observedCents: 100, differenceCents: 100 },
    { channel: 'online', recordedCents: 0, observedCents: null, differenceCents: null },
  ];
  assert.deepEqual(weekObservation(lines), {
    measured: ['cash', 'terminal'],
    variances: [
      { channel: 'cash', differenceCents: -100 },
      { channel: 'terminal', differenceCents: 100 },
    ],
  });
  assert.equal(weekObservation([{ ...lines[0], differenceCents: 0 }, ...lines.slice(1)]), null);
  assert.equal(weekObservation([lines[0], lines[0], lines[1]]), null);
  assert.equal(weekObservation(null), null);
  assert.deepEqual(
    weekObservation(lines.map((l) => ({ ...l, observedCents: l.recordedCents, differenceCents: 0 }))),
    { measured: ['cash', 'terminal', 'online'], variances: [] },
  );
  const buckets = lines.map((l) => ({
    channel: l.channel,
    count: 1,
    principalCents: 90,
    tipCents: 10,
    grossCents: 100,
  }));
  // Same total doesn't mean same source data: a changed count or principal/tip split matters.
  assert.deepEqual(
    changedChannels(buckets, { cash: [1, 90, 10], terminal: [1, 91, 9], online: [2, 90, 10] }),
    ['terminal', 'online'],
  );
  assert.equal(
    changedChannels([{ ...buckets[0], grossCents: 101 }, ...buckets.slice(1)], {
      cash: [1, 90, 10],
      terminal: [1, 90, 10],
      online: [1, 90, 10],
    }),
    null,
  );
});
