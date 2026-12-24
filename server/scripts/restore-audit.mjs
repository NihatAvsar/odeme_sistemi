// Read-only smoke check for a restored staging copy. Uses only SELECT and a read-only snapshot;
// never follows foreign keys into another database or logs rows, amounts, IDs, tokens or DSNs.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expectedHistory, inspectMigrationHistory } from './migration-history.mjs';
import { connect } from './db-connection.mjs';
import { inspectLegacyIntegrity, openBillReceiptMismatchQuery } from './data-integrity.mjs';

// Fixed repository-owned identifiers; do not build SQL using table names read from the server.
const links = {
  restaurants: {},
  tables: { restaurantId: 'restaurants' },
  table_sessions: { restaurantId: 'restaurants', tableId: 'tables' },
  menu_categories: { restaurantId: 'restaurants' },
  menu_items: { restaurantId: 'restaurants', categoryId: 'menu_categories' },
  menu_option_groups: { restaurantId: 'restaurants', menuItemId: 'menu_items' },
  menu_options: { groupId: 'menu_option_groups' },
  restaurant_settings: { restaurantId: 'restaurants' },
  promotions: { restaurantId: 'restaurants' },
  orders: { restaurantId: 'restaurants', sessionId: 'table_sessions' },
  order_requests: {
    restaurantId: 'restaurants',
    tableSessionId: 'table_sessions',
    orderId: 'orders',
  },
  order_items: { orderId: 'orders', menuItemId: 'menu_items' },
  payments: { orderId: 'orders' },
  payment_allocations: { paymentId: 'payments', orderItemId: 'order_items' },
  tips: { paymentId: 'payments' },
  table_actions: {
    restaurantId: 'restaurants',
    tableId: 'tables',
    sessionId: 'table_sessions',
  },
  audit_logs: {},
  staff_accounts: { restaurantId: 'restaurants' },
  staff_sessions: { staffId: 'staff_accounts' },
  table_guest_sessions: { tableSessionId: 'table_sessions' },
  daily_closing_checks: { restaurantId: 'restaurants' },
};
const paymentChecks = {
  // Mirrors the checkout eligibility invariant. Never manufacture or change an observed payment.
  openBillReceiptMismatch: openBillReceiptMismatchQuery,
  activeHoldAboveBalance: `SELECT 1 FROM orders o JOIN payments p ON p.orderId=o.id
    WHERE p.status IN ('INITIATED','PENDING') GROUP BY o.id,o.remaining HAVING SUM(p.amount)>o.remaining LIMIT 1`,
  confirmedTipMismatch: `SELECT 1 FROM payments p LEFT JOIN tips t ON t.paymentId=p.id
    WHERE p.status='SUCCESS' AND p.isTest IS NOT NULL
      AND (p.tipAmount<0 OR p.tipAmount<>COALESCE(t.amount,0)) LIMIT 1`,
  invalidPaymentAmount: `SELECT 1 FROM payments WHERE amount<0 OR tipAmount<0 LIMIT 1`,
  closingStaffTenantMismatch: `SELECT 1 FROM daily_closing_checks d JOIN staff_accounts s ON s.id=d.recordedById
    WHERE d.restaurantId<>s.restaurantId LIMIT 1`,
};
export async function auditRestoredDatabase(db) {
  const history = await expectedHistory();
  const defects = [],
    advisory = {};
  const finding = (s) => defects.push(s);
  // No concurrent DDL during this check. The InnoDB business rows have one repeatable-read snapshot.
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await db.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  try {
    const tables = new Map(
      (
        await db.query(
          "SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'",
        )
      ).map((r) => [r.name, r.engine]),
    );
    const want = [...Object.keys(links), '_prisma_migrations'];
    const missing = want.filter((t) => !tables.has(t));
    for (const t of missing) finding('missingTable:' + t);
    for (const t of want)
      if (tables.has(t) && String(tables.get(t)).toLowerCase() !== 'innodb')
        finding('unexpectedEngine:' + t);
    advisory.extraTableCount = [...tables.keys()].filter((t) => !want.includes(t)).length;
    if (!missing.length) {
      for (const problem of await inspectMigrationHistory(db, history)) finding(problem);
      // Ignore cross-schema constraints; a restored copy must never depend on production.
      const fk = new Set(
        (
          await db.query(`SELECT TABLE_NAME t,COLUMN_NAME c,REFERENCED_TABLE_NAME p FROM information_schema.KEY_COLUMN_USAGE
          WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_COLUMN_NAME='id'`)
        ).map((r) => r.t + '.' + r.c + '>' + r.p),
      );
      for (const [table, parents] of Object.entries(links))
        for (const [col, parent] of Object.entries(parents)) {
          if (!fk.has(table + '.' + col + '>' + parent))
            finding('missingForeignKey:' + table + '.' + col);
          const hit = await db.query(
            `SELECT 1 FROM \`${table}\` c WHERE c.\`${col}\` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM \`${parent}\` p WHERE p.id=c.\`${col}\`) LIMIT 1`,
          );
          if (hit.length) finding('orphanedReference:' + table + '.' + col);
        }
      if (
        (
          await db.query(
            'SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA IS NOT NULL AND REFERENCED_TABLE_SCHEMA<>DATABASE() LIMIT 1',
          )
        ).length
      )
        finding('crossDatabaseForeignKey');
      for (const label of await inspectLegacyIntegrity(db, new Set(tables.keys())))
        finding('integrity:' + label);
      for (const [label, sql] of Object.entries(paymentChecks))
        if ((await db.query(sql)).length) finding(label);
      const [summary] = await db.query(`SELECT
        COALESCE(SUM(CASE WHEN status IN ('INITIATED','PENDING') THEN 1 ELSE 0 END),0) AS pending,
        COALESCE(SUM(CASE WHEN isTest IS NULL THEN 1 ELSE 0 END),0) AS unclassified FROM payments`);
      advisory.unresolvedPayments = String(summary.pending);
      advisory.historicalModeUnknown = String(summary.unclassified);
    }
    return {
      mode: 'read-only-staging-audit',
      ok: defects.length === 0,
      checks: {
        expectedTables: want.length,
        expectedMigrations: history.size,
        expectedForeignKeys: Object.values(links).reduce((n, f) => n + Object.keys(f).length, 0),
      },
      findings: defects,
      advisory,
    };
  } finally {
    await db.rollback();
  }
}
async function main() {
  let db;
  try {
    const u = new URL(process.env.RESTORE_AUDIT_DATABASE_URL ?? '');
    if (!u.pathname.slice(1)) throw new Error('Named audit database required');
    db = await connect(u);
    const report = await auditRestoredDatabase(db);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 2;
  } catch (e) {
    const code =
      typeof e?.code === 'string' && /^[A-Z0-9_]{1,42}$/.test(e.code) ? e.code : 'CHECK_NOT_COMPLETED';
    console.error(
      `Restore audit stopped (${code}); use an explicitly named RESTORE_AUDIT_DATABASE_URL on loopback or a secure local tunnel and the matching release schema.`,
    );
    process.exitCode = 1;
  } finally {
    await db?.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await main();
