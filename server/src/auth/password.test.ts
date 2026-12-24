import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, verifyPassword } from './password.js';
import { createOpaqueToken, isOpaqueToken, readCookieToken, tokenHash } from './tokens.js';
test('passwords have independent salts, bounded input and no plaintext in storage', async () => {
  const password = 'fixture-generated-passphrase';
  const first = await hashPassword(password),
    second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.ok(!first.includes(password));
  assert.ok(await verifyPassword(password, first));
  assert.ok(!(await verifyPassword('another fixture', first)));
  assert.ok(!(await verifyPassword(password, null)));
  assert.ok(!(await verifyPassword(password, 'not-a-supported-format')));
  await assert.rejects(() => hashPassword('short'));
  await assert.rejects(() => hashPassword(' '.repeat(16)));
  await assert.rejects(() => hashPassword('𝓐'.repeat(7)));
  await assert.rejects(() => hashPassword('ş'.repeat(140)));
});
test('opaque grants use separate raw and persisted forms; ambiguous cookies are rejected', () => {
  const t = createOpaqueToken();
  assert.ok(isOpaqueToken(t));
  assert.ok(!isOpaqueToken('12'));
  assert.notEqual(t, createOpaqueToken());
  assert.match(tokenHash(t), /^[0-9a-f]{64}$/);
  assert.equal(readCookieToken('other=x; staff=' + t, 'staff'), t);
  assert.equal(readCookieToken('staff=' + t + '; staff=' + t, 'staff'), null);
  assert.equal(readCookieToken('staff=bad', 'staff'), null);
});
