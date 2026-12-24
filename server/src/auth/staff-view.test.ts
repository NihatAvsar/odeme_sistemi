import { strict as assert } from 'node:assert';
import test from 'node:test';
import { staffViewMatches } from './staff-view.js';

test('scope precondition distinguishes tenant, account and role without serving as a credential', () => {
  const staff = { restaurantId: 'demo/iki', id: 'servis üyesi', role: 'WAITER' };
  const expected = 'demo%2Fiki/servis%20%C3%BCyesi/WAITER';
  assert.equal(staffViewMatches(expected, staff), true);
  assert.equal(staffViewMatches(undefined, staff), true); // Cookie/role checks still happen first.
  for (const stale of [
    '',
    expected + '/extra',
    expected.replace('WAITER', 'OWNER'),
    expected.replace('iki', 'bir'),
    expected.replace('servis', 'mutfak'),
  ])
    assert.equal(staffViewMatches(stale, staff), false);
});
