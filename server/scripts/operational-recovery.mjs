// Safety boundary: only tools/prove-database.sh may nominate a disposable container for STOP/START.
// Never control a live service. The test creates/drops only its own brand-new, random database.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { connect } from './db-connection.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
function run(exe, args, { cwd = root, env = process.env } = {}) {
  const r = spawnSync(exe, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 90_000,
  });
  // Don't echo Prisma output, synthetic credentials, session tokens or the database URL.
  if (r.error || r.status !== 0) {
    const safe = String(r.stderr ?? '').match(/expiry-boundary:[ a-z0-9=./_-]+/i)?.[0] ?? '';
    throw new Error(`${path.basename(exe)} ${args[0]} failed (${r.error?.code ?? r.status}). ${safe}`);
  }
  return r.stdout.trim();
}
async function port() {
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
async function withConnection(url, fn) {
  const c = await connect(url);
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
function namedTarget(dsn) {
  if (!dsn) throw new Error('An explicit disposable test server is required');
  const u = new URL(dsn);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ||
    !['', '/'].includes(u.pathname) ||
    u.protocol !== 'mysql:' ||
    u.searchParams.get('sslaccept') !== 'strict'
  ) {
    throw new Error(
      'Recovery proof requires a loopback server, no database name, and verified TLS (sslaccept=strict).',
    );
  }
  return u;
}
async function stopApi(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const done = once(child, 'exit');
  child.kill('SIGTERM');
  const closed = await Promise.race([done.then(() => true), delay(3000, false, { ref: false })]);
  if (!closed) {
    child.kill('SIGKILL');
    await done;
  }
}
async function awaitReady(base, child, deadlineMs = 45_000) {
  const start = performance.now();
  do {
    if (child.exitCode !== null || child.signalCode)
      throw new Error('Compiled API exited before database readiness recovered');
    try {
      const r = await fetch(base + '/ready', {
        signal: AbortSignal.timeout(4500),
      });
      if (r.ok && (await r.json()).dependencies?.database === 'ok')
        return Math.round(performance.now() - start);
    } catch {}
    await delay(300);
  } while (performance.now() - start < deadlineMs);
  throw new Error('Compiled API did not regain database readiness inside the 45-second test bound.');
}
async function assertLedger(url) {
  await withConnection(url, async (db) => {
    const [o] = await db.query(
      "SELECT paidTotal,remaining,total,status FROM orders WHERE id='demo-order-1'",
    );
    assert.deepEqual(
      [o.paidTotal, o.remaining, o.total, o.status],
      ['65.00', '220.00', '285.00', 'PARTIALLY_PAID'],
    );
    const p = await db.query('SELECT id,status,amount,tipAmount FROM payments ORDER BY id');
    assert.deepEqual(
      p.map((r) => [r.id, r.status, r.amount, r.tipAmount]),
      [
        ['hold', 'PENDING', '20.00', '0.00'],
        ['settled', 'SUCCESS', '65.00', '3.00'],
      ],
    );
    assert.deepEqual(
      (
        await db.query(
          'SELECT paymentId,orderItemId,quantity,amount FROM payment_allocations ORDER BY paymentId',
        )
      ).map((a) => [a.paymentId, a.orderItemId, a.quantity, a.amount]),
      [
        ['hold', 'orderitem-2', 1, '20.00'],
        ['settled', 'orderitem-1', 1, '65.00'],
      ],
    );
    assert.deepEqual(
      (await db.query('SELECT paymentId,amount FROM tips')).map((t) => [t.paymentId, t.amount]),
      [['settled', '3.00']],
    );
  });
}
async function simulatedCalendar(url, env) {
  // Advance the application's actual cleaner through UTC boundaries without changing the machine clock.
  const base = Date.UTC(2200, 0, 1),
    day = 86_400_000,
    ages = [1, 7, 30, 90, 365];
  await withConnection(url, async (db) => {
    const account = (await db.query("SELECT id FROM staff_accounts WHERE username='recovery-owner'"))[0];
    for (const age of ages) {
      const at = new Date(base + age * day).toISOString().slice(0, -1).replace('T', ' ');
      await db.query('INSERT INTO staff_sessions(id,staffId,tokenHash,expiresAt) VALUES (?,?,?,?)', [
        `calendar-staff-${age}`,
        account.id,
        randomBytes(32).toString('hex'),
        at,
      ]);
      await db.query(
        "INSERT INTO table_guest_sessions(id,tableSessionId,tokenHash,expiresAt) VALUES (?,'session-demo-1',?,?)",
        [`calendar-guest-${age}`, randomBytes(32).toString('hex'), at],
      );
    }
  });
  // Import the built cleanup from a separate node process bound only to the synthetic schema.
  const proof = `import assert from 'node:assert/strict';import {purgeExpiredSessions} from './dist/auth/maintenance.js';import {prisma} from './dist/lib/prisma.js';
    const now=${base},day=${day},ages=[1,7,30,90,365];try {for(const t of [day-1,day,7*day,30*day,90*day]) {
      const clock=new Date(now+t);await purgeExpiredSessions(clock);
      const expected=ages.filter(d=>d*day>t).length;
      const staff=await prisma.staffSession.count({where:{id:{startsWith:'calendar-staff-'}}}); assert.equal(staff, expected, 'expiry-boundary: staff expected='+expected+' actual='+staff+' ms='+t);
      const guests=await prisma.tableGuestSession.count({where:{id:{startsWith:'calendar-guest-'}}}); assert.equal(guests, expected, 'expiry-boundary: guest expected='+expected+' actual='+guests+' ms='+t);
      assert.deepEqual(await purgeExpiredSessions(clock),{staff:0,guest:0});
    }}catch(e){if(e?.name!=='AssertionError')console.error('expiry-boundary: code='+String(e.code??e.name).replace(/[^a-z0-9]/gi,''));throw e;}finally{await prisma.$disconnect()}`;
  run(process.execPath, ['--input-type=module', '-e', proof], {
    cwd: path.join(root, 'server'),
    env,
  });
  await assertLedger(url);
}
/** Dependency injection is for independently launched disposable native-engine fixtures; never supplied by HTTP. */
export async function exerciseOperationalRecovery({ adminUrl, stopDatabase, startDatabase }) {
  const u = namedTarget(adminUrl),
    name = `odeme_mig_${randomBytes(9).toString('hex')}_recovery`;
  const target = new URL(u);
  target.pathname = `/${name}`;
  for (const [key, v] of [
    ['connect_timeout', '1'],
    ['pool_timeout', '2'],
    ['socket_timeout', '3'],
    ['connection_limit', '4'],
  ])
    target.searchParams.set(key, v);
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: target.href,
    CORS_ORIGIN: 'http://localhost:5173',
    TRUST_PROXY: 'false',
    PAYMENT_PROVIDER: 'disabled',
    LOG_LEVEL: 'error',
  };
  let child,
    uncommitted,
    offline = false,
    created = false;
  try {
    await withConnection(u.href, (c) =>
      c.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`),
    );
    created = true;
    run(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env });
    const server = path.join(root, 'server'),
      pass = randomBytes(24).toString('base64url');
    run(process.execPath, ['--import', 'tsx', 'src/seed.ts'], {
      cwd: server,
      env,
    });
    run(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/cli/staff.ts',
        'create',
        'demo-restaurant',
        'recovery-owner',
        'OWNER',
        'Recovery fixture',
      ],
      { cwd: server, env: { ...env, STAFF_PASSWORD: pass } },
    );
    await withConnection(target.href, async (db) => {
      await db.query(
        "UPDATE orders SET status='PARTIALLY_PAID',paidTotal=65,remaining=220 WHERE id='demo-order-1'",
      );
      await db.query(
        "UPDATE order_items SET status='PARTIALLY_PAID',paidQuantity=1 WHERE id='orderitem-1'",
      );
      await db.query(
        "INSERT INTO payments(id,orderId,type,status,amount,tipAmount,provider,idempotencyKey,isTest,processedAt,updatedAt) VALUES ('settled','demo-order-1','ITEM_SPLIT','SUCCESS',65,3,'FIXTURE','paid-key',true,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3)),('hold','demo-order-1','ITEM_SPLIT','PENDING',20,0,'FIXTURE','open-key',true,NULL,UTC_TIMESTAMP(3))",
      );
      await db.query(
        "INSERT INTO payment_allocations(id,paymentId,orderItemId,amount,quantity) VALUES ('pa','settled','orderitem-1',65,1),('pb','hold','orderitem-2',20,1)",
      );
      await db.query("INSERT INTO tips(id,paymentId,amount) VALUES ('tip','settled',3)");
    });
    const apiPort = await port(),
      base = `http://127.0.0.1:${apiPort}`;
    // Run the compiled application on loopback only. No provider or integration keys are needed.
    const startup =
      "import {createApp} from './dist/app.js';createApp().listen(Number(process.env.PORT),'127.0.0.1')";
    child = spawn(process.execPath, ['--input-type=module', '-e', startup], {
      cwd: server,
      env: { ...env, PORT: String(apiPort) },
      stdio: 'ignore',
    });
    await awaitReady(base, child);
    const headers = {
      Origin: 'http://localhost:5173',
      'Content-Type': 'application/json',
      'X-Requested-With': 'restaurant-app',
    };
    const login = await fetch(base + '/api/staff/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        restaurantSlug: 'demo-restaurant',
        username: 'recovery-owner',
        password: pass,
      }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(login.status, 200);
    await login.json();
    const cookie = login.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
    assert(cookie);
    const scoped = async () => {
      const r = await fetch(base + '/api/admin/tables', {
        headers: { ...headers, Cookie: cookie },
        signal: AbortSignal.timeout(6000),
      });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).length, 12);
    };
    await scoped();
    await assertLedger(target.href);
    for (let cycle = 1; cycle <= 2; cycle++) {
      if (cycle === 2) {
        // Open a deliberately uncommitted transaction only on our fresh synthetic schema.
        // If a DB restart ever exposes either half, the full ledger checks below fail.
        uncommitted = await connect(target.href);
        // The expected server disconnect must not become an unhandled driver event.
        uncommitted.on('error', () => {});
        await uncommitted.beginTransaction();
        await uncommitted.query(
          "UPDATE payments SET status='SUCCESS',processedAt=UTC_TIMESTAMP(3) WHERE id='hold'",
        );
        await uncommitted.query("UPDATE orders SET paidTotal=85,remaining=200 WHERE id='demo-order-1'");
        assert.equal(
          (await uncommitted.query("SELECT status FROM payments WHERE id='hold'"))[0].status,
          'SUCCESS',
        );
        await assertLedger(target.href); // a separate session still sees the last committed values
      }
      offline = true;
      await stopDatabase();
      const alive = await fetch(base + '/health', {
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(alive.status, 200);
      await alive.json();
      const down = await fetch(base + '/ready', {
        signal: AbortSignal.timeout(10000),
      });
      assert.equal(down.status, 503);
      assert.equal((await down.json()).dependencies?.database, 'error');
      const since = performance.now();
      await startDatabase();
      offline = false;
      await awaitReady(base, child);
      await scoped();
      await assertLedger(target.href);
      if (uncommitted) {
        uncommitted.destroy();
        uncommitted = undefined;
        console.log(
          'PASS: interruption discarded both uncommitted order and payment changes; a prior confirmed receipt and pending hold survived.',
        );
      }
      console.log(
        `PASS: DB interruption ${cycle}/2, /health stayed up, /ready 503→200, same server process/session + unchanged held/paid rows (${Math.round(performance.now() - since)} ms from fixture restart through checks).`,
      );
    }
    await stopApi(child);
    child = undefined;
    await simulatedCalendar(target.href, env);
    console.log(
      'PASS: 90 simulated UTC days / five expiry boundaries, repeated cleaner is a no-op and paid/held ledger is unchanged (not a 90-day uptime test).',
    );
  } finally {
    uncommitted?.destroy();
    await stopApi(child);
    if (offline) await startDatabase();
    if (created) await withConnection(u.href, (c) => c.query(`DROP DATABASE \`${name}\``));
  }
}
async function cli() {
  const dsn = process.env.ODEME_TEST_ADMIN_URL,
    u = namedTarget(dsn),
    id = process.env.ODEME_TEST_CONTAINER_ID ?? '',
    stamp = process.env.ODEME_RECOVERY_FIXTURE ?? '';
  if (!/^[a-f0-9]{64}$/.test(id) || !/^[a-f0-9]{32}$/.test(stamp))
    throw new Error('Recovery is available only inside a newly launched prove-database.sh fixture.');
  if (
    run('docker', ['inspect', '--format', '{{index .Config.Labels "org.odeme.recovery"}}', id]) !==
      stamp ||
    run('docker', ['port', id, '3306/tcp']) !== `127.0.0.1:${u.port}`
  )
    throw new Error('Refusing to control an unrelated container/port.');
  await exerciseOperationalRecovery({
    adminUrl: dsn,
    stopDatabase: () => run('docker', ['stop', '--time', '20', id]),
    startDatabase: () => run('docker', ['start', id]),
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await cli();
