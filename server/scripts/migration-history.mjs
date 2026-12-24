// Compare the release's files against the restore/upgrade target. Never edit migration history.
// Line endings may differ between the Windows workstation and the deployment checkout.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const migrationsDir = fileURLToPath(new URL('../../prisma/migrations/', import.meta.url));
export async function expectedHistory() {
  const out = new Map();
  for (const d of (await readdir(migrationsDir, { withFileTypes: true })).filter((d) =>
    d.isDirectory(),
  )) {
    const sql = await readFile(path.join(migrationsDir, d.name, 'migration.sql'), 'utf8');
    const lf = sql.replaceAll('\r\n', '\n');
    out.set(
      d.name,
      new Set(
        [sql, lf, lf.replaceAll('\n', '\r\n')].map((s) => createHash('sha256').update(s).digest('hex')),
      ),
    );
  }
  if (!out.size) throw new Error('No repository migration files.');
  return out;
}
export async function inspectMigrationHistory(db, expected, { allowPendingSuffix = false } = {}) {
  const issues = new Set();
  const rows = await db.query(
    'SELECT migration_name AS name, checksum, finished_at AS finished, rolled_back_at AS rolled FROM _prisma_migrations',
  );
  const completed = rows.filter((r) => r.finished && !r.rolled),
    counts = new Map();
  if (rows.some((r) => !r.finished && !r.rolled)) issues.add('unfinishedMigration');
  for (const row of completed) {
    counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
    if (!expected.has(row.name)) issues.add('unrecognizedAppliedMigration');
    else if (!expected.get(row.name).has(row.checksum)) issues.add('changedMigrationChecksum');
  }
  if (!completed.length) issues.add('emptyMigrationHistory');
  if ([...counts.values()].some((n) => n > 1)) issues.add('repeatedAppliedMigration');
  let missing = false;
  for (const name of [...expected.keys()].sort()) {
    if (!counts.has(name)) {
      missing = true;
      if (!allowPendingSuffix) issues.add('missingAppliedMigration');
    } else if (missing) issues.add('gapInAppliedHistory');
  }
  return [...issues];
}
