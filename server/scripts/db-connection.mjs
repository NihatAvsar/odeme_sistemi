import mariadb from 'mariadb';
import { databasePoolOptions } from '../src/lib/database-options.ts';

/** No connection fallback: callers must provide the intended DSN explicitly. */
export function connect(url) {
  const u = new URL(url);
  if (u.protocol !== 'mysql:') throw new Error('Expected a mysql:// URL');
  // Only local databases (or an operator-provided secure tunnel). Honor the same TLS settings
  // as the application, including the CA path; no unauthenticated key retrieval to warm auth caches.
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) {
    throw new Error('Use a loopback address or a local secure tunnel.');
  }
  const named = Boolean(u.pathname.slice(1));
  if (!named) u.pathname = '/mysql'; // only to parse options; the admin connection selects no database
  const opts = databasePoolOptions(u.href);
  return mariadb.createConnection({ ...opts, database: named ? opts.database : undefined,
    connectTimeout: opts.connectTimeout ?? 5000, dateStrings: true });
}

/** Matches the target utf8mb4_bin comparison, including trailing-space semantics. No raw IDs are logged. */
export async function duplicateProviderReferenceGroups(db) {
  const [row] = await db.query(`SELECT COUNT(*) AS total FROM (
    SELECT 1 FROM payments WHERE providerRef IS NOT NULL
    GROUP BY provider, CONVERT(providerRef USING utf8mb4) COLLATE utf8mb4_bin HAVING COUNT(*) > 1
  ) AS duplicates`);
  return Number(row.total);
}
