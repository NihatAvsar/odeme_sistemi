// Aggregate a sorted, stable inventory of structure, never data. No metadata or DSNs are logged.
// Names of the target database, cardinality, timestamps and AUTO_INCREMENT counters are excluded.
import { createHash } from 'node:crypto';

const catalogues = [
  [
    'tables',
    "SELECT TABLE_NAME, TABLE_TYPE, ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME<>'_prisma_migrations'",
  ],
  [
    'columns',
    "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, CHARACTER_SET_NAME, COLLATION_NAME, EXTRA, GENERATION_EXPRESSION FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME<>'_prisma_migrations'",
  ],
  [
    'indexes',
    "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, SUB_PART, COLLATION, INDEX_TYPE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME<>'_prisma_migrations'",
  ],
  [
    'constraints',
    "SELECT TABLE_NAME, CONSTRAINT_NAME, CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME<>'_prisma_migrations'",
  ],
  [
    'keys',
    "SELECT TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION, COLUMN_NAME, CASE WHEN REFERENCED_TABLE_SCHEMA IS NULL THEN NULL WHEN REFERENCED_TABLE_SCHEMA=DATABASE() THEN 'LOCAL' ELSE 'EXTERNAL' END AS key_scope, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME<>'_prisma_migrations'",
  ],
  [
    'actions',
    'SELECT TABLE_NAME, CONSTRAINT_NAME, MATCH_OPTION, UPDATE_RULE, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()',
  ],
  [
    'checks',
    'SELECT CONSTRAINT_NAME, CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()',
  ],
];
export async function schemaShape(db) {
  const [version] = await db.query('SELECT VERSION() AS v');
  const family = /^11\.8\..*mariadb/i.test(version.v)
    ? 'mariadb11.8'
    : /^8\.4\./.test(version.v)
      ? 'mysql8.4'
      : 'other';
  const digest = createHash('sha256');
  for (const [label, sql] of catalogues) {
    const rows = await db.query(sql);
    const words = rows
      .map((r) => JSON.stringify(Object.values(r).map((v) => (v === null ? null : String(v)))))
      .sort();
    digest.update(JSON.stringify([label, words]));
  }
  // The application migrations do not install views, triggers, routines or events. Custom
  // procedures/events/triggers (including those not covered by Prisma introspection) need review.
  const [objects] = await db.query(`SELECT
    (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()) +
    (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE()) +
    (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE()) AS n`);
  return { family, signature: digest.digest('hex'), extraProgrammableObjects: Number(objects.n) };
}
