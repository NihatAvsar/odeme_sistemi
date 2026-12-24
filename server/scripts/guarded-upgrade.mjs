// Opt-in maintenance operation. No implicit app DSN, no remote hosts, no fallback deployment,
// no shadow DB, db push, baseline adoption, seed, restore, deletion of rows, or provider calls.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { databaseConnection } from '../src/lib/database-options.ts';
import { connect } from './db-connection.mjs';
import { expectedHistory } from './migration-history.mjs';
import { assessPreflight, PreflightRefusal } from './migration-preflight.mjs';
import { auditRestoredDatabase } from './restore-audit.mjs';
import { schemaShape } from './schema-shape.mjs';
import knownShapes from './schema-shapes.json' with { type: 'json' };

const root = fileURLToPath(new URL('../../', import.meta.url));
class Guard extends Error {} // only closed, non-sensitive text created here may be printed
const refuse = (message) => {
  throw new Guard(message);
};

export function upgradeTarget(raw, confirm, mode) {
  // Reject credentials/options by category only. No URL, username, file path or database name in logs.
  if (!raw) refuse('Explicit UPGRADE_DATABASE_URL required; DATABASE_URL is never used as a fallback.');
  let parsed;
  try {
    parsed = databaseConnection(raw);
  } catch {
    refuse('Invalid named upgrade connection or TLS settings.');
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.host))
    refuse('Use an authorized loopback database or verified local tunnel.');
  if (/^(mysql|sys|information_schema|performance_schema|ndbinfo)$/i.test(parsed.database))
    refuse('A system database is not an application upgrade target.');
  if (mode === 'apply' && confirm !== parsed.database)
    refuse('Apply requires UPGRADE_CONFIRM_DATABASE to exactly match the intended database name.');
  return parsed;
}

const ledgerTotals = {
  orders:
    'SELECT status,COUNT(*) n,SUM(subtotal),SUM(discount),SUM(tax),SUM(serviceFee),SUM(total),SUM(paidTotal),SUM(remaining) FROM orders GROUP BY status',
  order_items:
    'SELECT status,COUNT(*) n,SUM(quantity),SUM(paidQuantity),SUM(lineTotal) FROM order_items GROUP BY status',
  payments:
    'SELECT status,currency,COUNT(*) n,SUM(amount),SUM(tipAmount) FROM payments GROUP BY status,currency',
  payment_allocations:
    'SELECT COUNT(*) n,SUM(amount),SUM(quantity) FROM payment_allocations HAVING COUNT(*)>0',
  tips: 'SELECT COUNT(*) n,SUM(amount) FROM tips HAVING COUNT(*)>0',
};
async function controls(db, tables) {
  const digest = createHash('sha256');
  for (const [name, sql] of Object.entries(ledgerTotals)) {
    const rows = tables.has(name) ? await db.query(sql) : [];
    digest.update(
      JSON.stringify([
        name,
        rows.map((r) => JSON.stringify(Object.values(r).map((v) => (v === null ? null : String(v))))).sort(),
      ]),
    );
  }
  return digest.digest('hex');
}
async function snapshot(db, read) {
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  try {
    return await read();
  } finally {
    await db.rollback();
  }
}
function prisma(url, args, reason) {
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'node_modules/prisma/build/index.js'), ...args],
    {
      cwd: root,
      env: { ...process.env, DATABASE_URL: url, NO_COLOR: '1' },
      encoding: 'utf8',
      timeout: 240_000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (result.error || result.status !== 0) refuse(reason);
}
async function inspect(db, history) {
  return snapshot(db, async () => {
    const { tables, applied } = await assessPreflight(db);
    const { family, signature, extraProgrammableObjects } = await schemaShape(db);
    const head = applied.at(-1) ?? '(empty)';
    if (family === 'other') refuse('The guarded path was verified only for MySQL 8.4 or MariaDB 11.8.');
    if (extraProgrammableObjects)
      refuse('Custom triggers, routines or events need DBA review; no automatic upgrade.');
    if (['(empty)', ...history].some((name) => !knownShapes[name]?.[family]))
      refuse('Missing release schema signature for this database engine; review the pinned release.');
    if (knownShapes[head]?.[family] !== signature)
      refuse(
        'Physical schema differs from the recorded release prefix; compare an isolated copy before applying.',
      );
    return { applied, tables, family, controls: await controls(db, tables) };
  });
}

async function main() {
  let db,
    lock,
    deployStarted = false,
    mode = 'plan',
    step = 'arguments';
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length && !['--plan', '--apply'].includes(args[0])))
      refuse('Use --plan (default) or --apply, not both.');
    mode = args[0] === '--apply' ? 'apply' : 'plan';
    step = 'target';
    const target = upgradeTarget(
      process.env.UPGRADE_DATABASE_URL,
      process.env.UPGRADE_CONFIRM_DATABASE,
      mode,
    );
    const history = [...(await expectedHistory()).keys()].sort();
    step = 'connect';
    db = await connect(target.prismaUrl);
    if (mode === 'apply') {
      step = 'maintenanceLock';
      const key =
        'odeme-upgrade-' +
        createHash('sha256').update(target.database.toLowerCase()).digest('hex').slice(0, 44);
      const [row] = await db.query('SELECT GET_LOCK(?,0) AS locked', [key]);
      if (Number(row.locked) !== 1) refuse('Another guarded upgrade is already working on this database.');
      lock = key;
    }
    step = 'preflight';
    const before = await inspect(db, history);
    const pending = history.filter((name) => !before.applied.includes(name));
    // A plan on a fully migrated DB also checks money controls, without writing.
    if (mode === 'plan' && pending.length) {
      console.log(
        JSON.stringify(
          {
            mode,
            state: 'ready',
            engine: before.family,
            pending,
            databaseWrites: false,
            note: 'Before apply: verify a separate restore, stop all writers, drain/reconcile pending payments.',
          },
          null,
          2,
        ),
      );
      return;
    }
    if (pending.length) {
      step = 'deploy';
      deployStarted = true;
      prisma(
        target.prismaUrl,
        ['migrate', 'deploy'],
        'Prisma deployment did not complete. DDL may be partially applied; keep checkout closed and inspect the protected migration logs.',
      );
    }
    step = 'verifySchema';
    prisma(
      target.prismaUrl,
      ['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'],
      'Prisma could not confirm zero drift against the pinned release.',
    );
    const after = pending.length ? await inspect(db, history) : before;
    if (after.applied.length !== history.length) refuse('The release migration history is incomplete.');
    if (before.controls !== after.controls)
      refuse(
        'Financial counts or totals changed. Keep checkout closed and reconcile with the verified backup.',
      );
    step = 'verifyLedger';
    const audit = await auditRestoredDatabase(db);
    if (!audit.ok) refuse('The current schema/ledger audit found: ' + audit.findings.join(', '));
    console.log(
      JSON.stringify(
        {
          mode,
          state: pending.length ? 'applied' : 'current',
          engine: after.family,
          migrationsApplied: pending,
          databaseWrites: deployStarted,
          schemaDrift: false,
          financialControls: 'verified',
          audit: 'passed',
          advisory: audit.advisory,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    const reason =
      error instanceof Guard || error instanceof PreflightRefusal
        ? error.message
        : 'Unable to verify this step; inspect the secure local service logs.';
    console.error(
      JSON.stringify(
        {
          mode,
          state: 'blocked',
          step,
          changeState: deployStarted ? 'deployment-started' : 'no-target-writes',
          reason,
        },
        null,
        2,
      ),
    );
    // Once DDL has been attempted, failure is not a claim of rollback.
    process.exitCode = deployStarted ? 2 : 1;
  } finally {
    if (lock) {
      try {
        await db.query('SELECT RELEASE_LOCK(?)', [lock]);
      } catch {
        /* disconnect also releases it */
      }
    }
    if (db) {
      try {
        await db.end();
      } catch {
        /* prior outcome is authoritative */
      }
    }
  }
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
