import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { upgradeTarget } from './guarded-upgrade.mjs';
const privateMarker = 'hidden-fixture-password';
const local = (db, host = '127.0.0.1') => `mysql://fixture:${privateMarker}@${host}:3306/${db}`;

test('upgrade guard never falls back, accepts only named local targets and rejects system schemas before opening a connection', () => {
  for (const url of [
    '',
    local(''),
    local('mysql'),
    local('SYS'),
    local('restaurant', 'remote.invalid'),
    local('restaurant') + '?sslaccept=accept_invalid_certs',
  ]) {
    assert.throws(
      () => upgradeTarget(url, undefined, 'plan'),
      (e) => !e.message.includes(privateMarker),
    );
  }
  assert.equal(upgradeTarget(local('restaurant_stage'), undefined, 'plan').database, 'restaurant_stage');
  assert.equal(upgradeTarget(local('staging%5Fplace'), 'staging_place', 'apply').database, 'staging_place');
});
test('any name mismatch refuses apply, including normalization/case mistakes; target secrets are never echoed', () => {
  for (const confirm of [undefined, '', 'Restaurant_stage', 'other_db']) {
    assert.throws(
      () => upgradeTarget(local('restaurant_stage'), confirm, 'apply'),
      (e) => /exactly match/.test(e.message) && !e.message.includes(privateMarker),
    );
  }
});
test('CLI fails closed for accidental arguments or missing explicit target without querying app DATABASE_URL', () => {
  const path = fileURLToPath(new URL('guarded-upgrade.mjs', import.meta.url));
  for (const [args, expected] of [
    [['--yes'], 'arguments'],
    [['--apply', '--plan'], 'arguments'],
    [[], 'target'],
    [['--apply'], 'target'],
  ]) {
    const r = spawnSync(process.execPath, [path, ...args], {
      encoding: 'utf8',
      env: { ...process.env, UPGRADE_DATABASE_URL: '', DATABASE_URL: local('sensitive_app') },
      timeout: 8000,
    });
    const failure = JSON.parse(r.stderr);
    assert.equal(r.status, 1);
    assert.equal(failure.step, expected);
    assert.equal(failure.changeState, 'no-target-writes');
    assert(!r.stderr.includes(privateMarker));
    assert(!r.stderr.includes('sensitive_app'));
  }
});
