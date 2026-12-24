import assert from 'node:assert/strict';
import test from 'node:test';
import { changeCoworker, createCoworker, listDirectoryQuery } from './staff-directory-input.js';
const ownerPassword = 'Synthetic owners passphrase only';
test('staff roster forms normalize usernames and never accept browser-selected restaurant, grant or owner roles', () => {
  const person = {
    username: ' Door.Team ',
    displayName: '  Salon  ',
    role: 'WAITER',
    ownerPassword,
    initialPassword: 'Distinct fixture password',
  };
  assert.deepEqual(createCoworker.parse(person), { ...person, username: 'door.team', displayName: 'Salon' });
  for (const extras of [
    { role: 'OWNER' },
    { restaurantId: 'not-accepted' },
    { initialPassword: ownerPassword },
    { initialPassword: 'küçük' },
    { displayName: '\u2067ad' },
    { isActive: true },
    { initialPassword: 'ş'.repeat(129) },
  ])
    assert.equal(createCoworker.safeParse({ ...person, ...extras }).success, false);
  assert.deepEqual(listDirectoryQuery.parse({}), { status: 'active' });
  assert.equal(listDirectoryQuery.safeParse({ status: 'active', after: 'x'.repeat(65) }).success, false);
  assert.equal(listDirectoryQuery.safeParse({ take: '99999' }).success, false);
});
test('staff access commands are explicit and limited to the three assignable roles', () => {
  const base = { action: 'role', expectedRole: 'KITCHEN', role: 'WAITER', ownerPassword };
  assert.ok(changeCoworker.safeParse(base).success);
  for (const patch of [
    { role: 'OWNER' },
    { expectedRole: 'OWNER' },
    { action: 'enable' },
    { action: 'delete' },
    { force: true },
    { restaurantId: 'other' },
    { ownerPassword: '' },
  ])
    assert.equal(changeCoworker.safeParse({ ...base, ...patch }).success, false);
  assert.ok(changeCoworker.safeParse({ action: 'disable', expectedRole: 'CASHIER', ownerPassword }).success);
  assert.ok(changeCoworker.safeParse({ action: 'revoke', expectedRole: 'WAITER', ownerPassword }).success);
});
