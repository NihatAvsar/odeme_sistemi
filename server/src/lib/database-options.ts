import { readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import type { PoolConfig } from 'mariadb';

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
const supported = new Set(['sslaccept', 'sslcert', 'connection_limit', 'connect_timeout', 'pool_timeout', 'socket_timeout']);
function invalid(reason: string): never {
  // Never echo the input URL: it contains the database password.
  throw new Error(`Invalid DATABASE_URL: ${reason}`);
}
function integer(raw: string | null, lo: number, hi: number) {
  if (raw === null) return undefined;
  if (!/^\d+$/.test(raw)) invalid('expected an integer for a pool or timeout setting');
  const result = Number(raw);
  if (!Number.isSafeInteger(result) || result < lo || result > hi) invalid('pool or timeout setting outside allowed range');
  return result;
}
function unescape(value: string) {
  try { return decodeURIComponent(value); } catch { return invalid('invalid percent-encoding'); }
}
/** One validation policy for deployment CLI and application runtime. No network/secret-file reads. */
export function databaseConnection(raw: string, globalVerification = process.env.NODE_TLS_REJECT_UNAUTHORIZED) {
  let url: URL;
  try { url = new URL(raw); } catch { return invalid('expected mysql://user:password@host/database'); }
  if (url.protocol !== 'mysql:' || !url.hostname || !url.username || url.hash) invalid('expected a named MySQL connection without a fragment');
  const database = unescape(url.pathname.slice(1));
  if (!database || /[\/\0]/.test(database)) invalid('one database name is required');
  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (seen.has(key) || !supported.has(key)) invalid('duplicate or unsupported query option; see docs/database-upgrade.md');
    seen.add(key);
  }
  const sslaccept = url.searchParams.get('sslaccept');
  if (sslaccept !== null && sslaccept !== 'strict') invalid('sslaccept must be strict');
  const caFile = url.searchParams.get('sslcert');
  if (caFile !== null && (!isAbsolute(caFile) || caFile.includes('\0'))) invalid('sslcert must be an absolute CA certificate path');
  const tls = !loopback.has(url.hostname) || sslaccept === 'strict' || caFile !== null;
  if (tls && globalVerification === '0') invalid('TLS verification cannot be disabled');
  if (tls) url.searchParams.set('sslaccept', 'strict');
  const limit = integer(url.searchParams.get('connection_limit'), 1, 512);
  const connect = integer(url.searchParams.get('connect_timeout'), 1, 300);
  const acquire = integer(url.searchParams.get('pool_timeout'), 1, 3600);
  const socket = integer(url.searchParams.get('socket_timeout'), 0, 86400);
  const port = integer(url.port || null, 1, 65535) ?? 3306;
  return {
    prismaUrl: url.href, host: url.hostname.replace(/^\[|\]$/g, ''), port,
    user: unescape(url.username), password: unescape(url.password), database,
    tls, caFile, limit, connect, acquire, socket,
  };
}
/** Use the connector's verified TLS mode. There is no trust-all flag or automatic remote plaintext fallback. */
// MariaDB 3.4.5 supports permitRedirect at runtime; its PoolConfig typings omit that flag.
export function databasePoolOptions(raw: string): PoolConfig & { permitRedirect: false } {
  const c = databaseConnection(raw);
  let ca: Buffer | undefined;
  if (c.caFile) {
    try {
      const stat = statSync(c.caFile);
      if (!stat.isFile() || stat.size === 0 || stat.size > 1024 * 1024) throw new Error();
      ca = readFileSync(c.caFile);
    } catch { return invalid('cannot read the configured CA certificate file'); }
  }
  const ssl = c.tls ? {
    rejectUnauthorized: true, minVersion: 'TLSv1.2' as const,
    // With a preconnected socket Node needs the configured endpoint for DNS/IP verification.
    host: c.host, ...(isIP(c.host) ? {} : { servername: c.host }), ...(ca ? { ca } : {}),
  } : undefined;
  return {
    host: c.host, port: c.port, user: c.user, password: c.password, database: c.database,
    timezone: '+00:00', permitRedirect: false,
    ...(ssl ? { ssl } : {}),
    ...(c.limit === undefined ? {} : { connectionLimit: c.limit }),
    ...(c.connect === undefined ? {} : { connectTimeout: c.connect * 1000 }),
    ...(c.acquire === undefined ? {} : { acquireTimeout: c.acquire * 1000 }),
    ...(c.socket === undefined ? {} : { socketTimeout: c.socket * 1000 }),
  };
}
