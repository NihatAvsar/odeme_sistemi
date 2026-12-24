// A read-only aggregate report for an authorized operator through a local connection/tunnel.
// No tenant IDs, notes, hashes/URLs, IPs, user agents, names or individual payments are printed.
import 'dotenv/config';
import { connect } from './db-connection.mjs';
let db;
try {
  if (!process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.slice(1)) throw new Error('Explicit named loopback DATABASE_URL required');
  db=await connect(process.env.DATABASE_URL);
  const counters={
    expiredStaffSessions:"SELECT COUNT(*) n FROM staff_sessions WHERE expiresAt<=UTC_TIMESTAMP(3)",
    expiredGuestSessions:"SELECT COUNT(*) n FROM table_guest_sessions WHERE expiresAt<=UTC_TIMESTAMP(3)",
    terminalPaymentsWithRedirect:"SELECT COUNT(*) n FROM payments WHERE redirectUrl IS NOT NULL AND status IN ('SUCCESS','FAILED','CANCELLED','REFUNDED')",
    paymentsWithPayerLabel:"SELECT COUNT(*) n FROM payments WHERE payerName IS NOT NULL AND payerName<>''",
    auditRecordsWithNetworkContext:"SELECT COUNT(*) n FROM audit_logs WHERE JSON_EXTRACT(payload,'$.ip') IS NOT NULL OR JSON_EXTRACT(payload,'$.userAgent') IS NOT NULL",
  };
  const result={};
  for(const [label,sql] of Object.entries(counters)) result[label]=String((await db.query(sql))[0].n);
  console.log(JSON.stringify({mode:'aggregate-only; no changes',...result},null,2));
} catch(error){console.error(`Retention inventory stopped: ${error.code||error.message}`);process.exitCode=1;}
finally {await db?.end();}
