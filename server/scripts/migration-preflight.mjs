// Read-only classification; financial rows are never logged. No DDL, migration resolution or repair.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { connect, duplicateProviderReferenceGroups } from './db-connection.mjs';
import { expectedHistory, inspectMigrationHistory } from './migration-history.mjs';
import { inspectLegacyIntegrity, openBillReceiptMismatchQuery } from './data-integrity.mjs';
const additions = ['restaurant_settings', 'menu_option_groups', 'menu_options', 'promotions', 'table_actions'];
export class PreflightRefusal extends Error {}
const refuse = (reason) => { throw new PreflightRefusal(reason); };

export async function assessPreflight(db, log = () => {}) {
  const tables = new Set((await db.query(`SELECT TABLE_NAME AS name FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`)).map(row => row.name));
  const tracked = tables.has('_prisma_migrations');
  if (!tables.size) {
    log('Empty database. Use prisma migrate deploy; no baseline marking is needed.');
    return { tables, applied: [] };
  }
  if (!tables.has('payments')) refuse('Unrecognized schema; do not deploy automatically.');
  const found = additions.filter(name => tables.has(name));
  const migrations = tracked ? await db.query('SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at') : [];
  const applied = migrations.filter(row => row.finished_at && !row.rolled_back_at).map(row => row.migration_name);
  const failed = migrations.some(row => !row.finished_at && !row.rolled_back_at);
  const duplicates = await duplicateProviderReferenceGroups(db);
  const [pending] = await db.query("SELECT COUNT(*) AS total FROM payments WHERE status IN ('INITIATED','PENDING')");
  const [oldOpenFees] = await db.query("SELECT COUNT(*) AS total FROM orders WHERE status IN ('OPEN','PENDING_PAYMENT','PARTIALLY_PAID') AND serviceFee > 0 AND remaining > 0");
  log(`Open legacy orders with a service-fee balance to review: ${oldOpenFees.total}.`);
  log(`Finished recorded migrations: ${applied.length}. Legacy catch-up tables: ${found.length}/5.`);
  log(`Duplicate provider reference groups: ${duplicates}. Unsettled payments: ${pending.total}.`);
  if (failed) refuse('Unresolved failed migration. Review history and backups before continuing.');
  if (tracked) {
    const issues = await inspectMigrationHistory(db, await expectedHistory(), { allowPendingSuffix: true });
    if (issues.length) refuse(`Recorded migration history does not match this release: ${issues.join(', ')}. Compare the staging copy and deployed files; no migration was modified.`);
  }
  if (duplicates) refuse('Duplicate references need operator/provider reconciliation; no payments were modified.');
  if (Number(pending.total)) refuse('Stop checkout and reconcile/drain unsettled payments before deployment; none were changed.');
  if (Number(oldOpenFees.total)) refuse('Review open legacy bills with a service fee before restarting checkout; no historical totals were changed.');
  const integrity = await inspectLegacyIntegrity(db, tables);
  if (integrity.length) refuse(`Legacy integrity needs authorized reconciliation: ${integrity.join(', ')}. No rows changed.`);
  if ((await db.query(openBillReceiptMismatchQuery)).length)
    refuse('Open bill principal is not backed by posted TRY receipts; reconcile before deployment. No records were changed.');
  const caughtUp = applied.includes('20261224000100_catch_up_schema');
  if (!tracked || (found.length && !caughtUp) || (caughtUp && found.length !== 5))
    refuse('Untracked schema or partial drift. Compare the FULL database against the legacy schema; see docs/database-upgrade.md.');
  log('Coarse risk checks passed. This is not a schema equality check: confirm migration status, backup and staging proof before rollout.');
  return { tables, applied: applied.sort() };
}

async function main() {
  let db;
  try {
    await import('../src/config/load-env.ts');
    if (!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.slice(1))
      refuse('Explicit DATABASE_URL (named database) required.');
    db = await connect(process.env.DATABASE_URL);
    await assessPreflight(db, console.log);
  } catch (error) {
    // Never log driver/config text: it could include the caller's DSN, row data or statement.
    const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,42}$/.test(error.code) ? error.code : 'CHECK_NOT_COMPLETED';
    console.error(`Preflight stopped: ${error instanceof PreflightRefusal ? error.message : 'database error ' + code}`);
    process.exitCode = 1;
  } finally { await db?.end(); }
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
