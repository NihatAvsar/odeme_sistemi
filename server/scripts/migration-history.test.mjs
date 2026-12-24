import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expectedHistory, inspectMigrationHistory } from './migration-history.mjs';

const expected = new Map(['01', '02', '03'].map((k) => [k, new Set([k + 'sum'])]));
const row = (name, fields = {}) => ({
  name,
  checksum: name + 'sum',
  finished: new Date(0),
  rolled: null,
  ...fields,
});
const from = (rows, options) =>
  inspectMigrationHistory(
    {
      query: async (s) => {
        assert(s.startsWith('SELECT '));
        return rows;
      },
    },
    expected,
    options,
  );

test('valid earlier history is accepted only for an upgrade, not as a finished restore', async () => {
  assert.deepEqual(await from([row('01'), row('02')], { allowPendingSuffix: true }), []);
  assert.deepEqual(await from([row('01'), row('02')]), ['missingAppliedMigration']);
  assert.deepEqual(await from([row('01'), row('02'), row('03')]), []);
  assert.deepEqual(await from([row('01'), row('03')], { allowPendingSuffix: true }), [
    'gapInAppliedHistory',
  ]);
});
test('rolled back attempts can be replayed, unresolved failures, duplicates and changed files are reported as categories only', async () => {
  assert.deepEqual(
    await from([row('01', { finished: null, rolled: new Date(1) }), row('01'), row('02'), row('03')]),
    [],
  );
  const defects = await from([
    row('01'),
    row('01'),
    row('02', { finished: null }),
    row('03', { checksum: 'edited' }),
    row('unexpected-operator-private-name'),
  ]);
  for (const d of [
    'repeatedAppliedMigration',
    'unfinishedMigration',
    'changedMigrationChecksum',
    'unrecognizedAppliedMigration',
    'gapInAppliedHistory',
  ])
    assert(defects.includes(d));
  assert(!JSON.stringify(defects).includes('unexpected-operator-private-name'));
  assert((await from([], { allowPendingSuffix: true })).includes('emptyMigrationHistory'));
});
test('Prisma file checks distinguish edited SQL from Windows vs Unix line endings', async () => {
  const manifest = await expectedHistory();
  const migration = '20260505164820_init';
  const local = await readFile(
    new URL('../../prisma/migrations/' + migration + '/migration.sql', import.meta.url),
    'utf8',
  );
  const lf = local.replaceAll('\r\n', '\n');
  const hash = (s) => createHash('sha256').update(s).digest('hex');
  assert(manifest.get(migration).has(hash(lf)));
  assert(manifest.get(migration).has(hash(lf.replaceAll('\n', '\r\n'))));
  assert(!manifest.get(migration).has(hash(lf + '-- revised')));
});
test('audit rejects unnamed, remote and implicit targets without outputting connection details', () => {
  const cli = fileURLToPath(new URL('./restore-audit.mjs', import.meta.url));
  for (const value of [
    '',
    'mysql://hidden-user:hidden-pw@127.0.0.1/',
    'mysql://hidden-user:hidden-pw@remote.invalid/restored',
  ]) {
    const r = spawnSync(process.execPath, [cli], {
      env: {
        ...process.env,
        DATABASE_URL: 'mysql://hidden-user:hidden-pw@127.0.0.1:1/nondesignated',
        RESTORE_AUDIT_DATABASE_URL: value,
      },
      encoding: 'utf8',
      timeout: 8000,
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Restore audit stopped/);
    assert(![r.stderr, r.stdout].join('').includes('hidden-'));
  }
});
