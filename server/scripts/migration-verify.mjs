// Integration test: intentionally opt-in. Never adopts, truncates or drops an existing data set.
// Use a disposable local server and ODEME_TEST_ADMIN_URL=mysql://...@127.0.0.1:.../ (NO db name).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, duplicateProviderReferenceGroups } from './db-connection.mjs';
import { schemaShape } from './schema-shape.mjs';
import referenceShapes from './schema-shapes.json' with { type: 'json' };

const root = fileURLToPath(new URL('../../', import.meta.url));
const schema = path.join(root, 'prisma/schema.prisma');
const migrations = path.join(root, 'prisma/migrations');
const old = ['20260505164820_init', '20260505172432_order_requests', '20260506120724_menu_stock_admin'];
const catchup = '20261224000100_catch_up_schema';
const hardening = '20261224000200_checkout_identity_close';
const dsn = process.env.ODEME_TEST_ADMIN_URL;
if (!dsn || !['', '/'].includes(new URL(dsn).pathname)) {
  throw new Error('Refusing: ODEME_TEST_ADMIN_URL must explicitly address a disposable loopback server, with NO database name. DATABASE_URL is never used as a fallback.');
}
const admin = await connect(dsn); // helper rejects non-loopback hosts and query strings
const scratch = await mkdtemp(path.join(os.tmpdir(), 'odeme-migration-test-'));
const created = [], clients = [];
const runId = randomBytes(9).toString('hex');
const pass = message => console.log(`PASS: ${message}`);

function node(args, url, { cwd = root, status = 0, env = {} } = {}) {
  const r = spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout: 120_000,
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: url, ...env },
  });
  if (r.error) throw r.error;
  const data = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  assert.equal(r.status, status, `Unexpected process status: ${data.replaceAll(new URL(dsn).password || '__no_password__', '[redacted]')}`);
  return data;
}
const prisma = (url, args, options) => node([path.join(root, 'node_modules/prisma/build/index.js'), ...args], url, options);
const migrate = (url, config) => prisma(url, ['migrate','deploy', ...(config ? ['--config', config] : [])]);
const compare = url => prisma(url, ['migrate','diff','--from-config-datasource','--to-schema',schema,'--exit-code']);
const preflight = (url, status = 0) => node(['server/scripts/migration-preflight.mjs'], url, { status });
const guarded = (url, args = [], status = 0, env = {}) => JSON.parse(node(
  ['server/scripts/guarded-upgrade.mjs', ...args], url,
  { status, env: { DATABASE_URL: 'mysql://ignored@127.0.0.1:1/not_the_target', UPGRADE_DATABASE_URL: url,
    UPGRADE_CONFIRM_DATABASE: new URL(url).pathname.slice(1), ...env } },
).trim());
const seed = (url, options = {}) => node(['--import','tsx','src/seed.ts'], url, { cwd: path.join(root, 'server'), ...options });
async function sandbox(type) {
  const name = `odeme_mig_${runId}_${type}`;
  assert.match(name, /^odeme_mig_[a-f0-9]{18}_[a-z]+$/);
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`); // no IF NOT EXISTS
  created.push(name); // only after successful CREATE (collision is never adopted)
  const u = new URL(dsn); u.pathname = `/${name}`;
  const db = await connect(u); clients.push(db);
  return { url: u.href, db };
}
async function configFor(names) {
  const dir = await mkdtemp(path.join(scratch, 'history-')), dest = path.join(dir,'migrations');
  await mkdir(dest);
  for (const name of [...names, 'migration_lock.toml']) await cp(path.join(migrations,name), path.join(dest,name), {recursive:true});
  const config = path.join(dir, 'prisma.config.mjs');
  await writeFile(config, `export default { schema: ${JSON.stringify(schema)}, migrations: { path: ${JSON.stringify(dest)} }, datasource: { url: process.env.DATABASE_URL, shadowDatabaseUrl: process.env.MIGRATION_VERIFY_SHADOW } };`);
  return config;
}
async function legacyRows(db) {
  await db.query("INSERT INTO restaurants (id,name,slug,updatedAt) VALUES ('legacy-r','Legacy fixture','legacy-fixture',NOW())");
  await db.query("INSERT INTO tables (id,restaurantId,code,qrToken,updatedAt) VALUES ('legacy-t','legacy-r','20','legacy-qr-A',NOW())");
  await db.query("INSERT INTO table_sessions (id,restaurantId,tableId,updatedAt) VALUES ('legacy-s','legacy-r','legacy-t',NOW())");
  await db.query("INSERT INTO orders (id,restaurantId,sessionId,status,subtotal,serviceFee,total,paidTotal,remaining,updatedAt) VALUES ('legacy-o','legacy-r','legacy-s','PAID',100,8,108,108,0,NOW())");
  await db.query("INSERT INTO order_items (id,orderId,nameSnapshot,unitPriceSnapshot,quantity,lineTotal,paidQuantity,status,updatedAt) VALUES ('legacy-i','legacy-o','Fixture',100,1,100,1,'PAID',NOW())");
  await db.query("INSERT INTO payments (id,orderId,type,status,amount,tipAmount,currency,provider,providerRef,idempotencyKey,updatedAt) VALUES ('legacy-p','legacy-o','FULL_BILL','SUCCESS',108,2,'TRY','LEGACY','TokenABCDEFG','legacy-key',NOW())");
  await db.query("INSERT INTO payment_allocations (id,paymentId,orderItemId,amount,quantity) VALUES ('legacy-a','legacy-p','legacy-i',108,1)");
  await db.query("INSERT INTO tips (id,paymentId,amount) VALUES ('legacy-tip','legacy-p',2)");
}
async function confirmedHistory(db) {
  const [a] = await db.query("SELECT total,paidTotal,remaining,serviceFee,status FROM orders WHERE id = 'legacy-o'");
  assert.deepEqual([a.total, a.paidTotal, a.remaining, a.serviceFee, a.status], ['108.00','108.00','0.00','8.00','PAID']);
  const [p] = await db.query("SELECT providerRef,amount,tipAmount,isTest,requestHash FROM payments WHERE id = 'legacy-p'");
  assert.deepEqual([p.providerRef,p.amount,p.tipAmount,p.isTest,p.requestHash], ['TokenABCDEFG','108.00','2.00',null,null]);
  const [t] = await db.query("SELECT tip.amount AS tip, a.amount AS principal, a.quantity FROM tips tip JOIN payment_allocations a ON tip.paymentId=a.paymentId WHERE tip.paymentId='legacy-p'");
  assert.deepEqual([t.tip,t.principal,t.quantity], ['2.00','108.00',1]);
}
try {
  const histories = (await readdir(migrations, { withFileTypes: true })).filter(x => x.isDirectory()).map(x => x.name).sort();
  for (const name of [...old, catchup, hardening]) assert(histories.includes(name));
  // Independently reconstruct each physical prefix from source SQL in a newly created DB.
  // A new migration's candidate signature is *only* printed here for explicit maintainer review.
  const reference = await sandbox('shapes');
  for (const stage of ['(empty)', ...histories]) {
    if (stage !== '(empty)') prisma(reference.url, ['db','execute','--file',path.join(migrations,stage,'migration.sql')]);
    const shape = await schemaShape(reference.db);
    assert.equal(shape.extraProgrammableObjects, 0);
    assert.equal(shape.signature, referenceShapes[stage]?.[shape.family], 'Review test-only physical shape: ' + stage + ' ' + shape.family + ' ' + shape.signature);
  }
  pass('Empty and all six migration prefixes match the physical schema manifest for this engine');
  const original = await configFor(old), frozen = await configFor([...old,catchup]);
  const clean = await sandbox('clean');
  const proposed = guarded(clean.url); assert.equal(proposed.state, 'ready'); assert.deepEqual(proposed.pending, histories);
  assert.equal((await clean.db.query('SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()'))[0].n,0n, 'Default upgrade plan must not create a history table or any schema.');
  assert.match(guarded(clean.url,['--apply'],1,{UPGRADE_CONFIRM_DATABASE:'wrong-synthetic-target'}).reason,/exactly match/);
  preflight(clean.url);
  const lock = 'odeme-upgrade-' + createHash('sha256').update(new URL(clean.url).pathname.slice(1).toLowerCase()).digest('hex').slice(0,44);
  const [owned] = await clean.db.query('SELECT GET_LOCK(?,0) n',[lock]);assert.equal(Number(owned.n),1);
  try { const busy = guarded(clean.url,['--apply'],1);assert.equal(busy.step,'maintenanceLock');assert.equal(busy.changeState,'no-target-writes'); }
  finally { await clean.db.query('SELECT RELEASE_LOCK(?)',[lock]); }
  const installed = guarded(clean.url,['--apply']);assert.equal(installed.state,'applied');assert.deepEqual(installed.migrationsApplied,histories);
  const current = guarded(clean.url,['--apply']);assert.equal(current.state,'current');assert.equal(current.databaseWrites,false);
  migrate(clean.url); compare(clean.url); preflight(clean.url);
  pass('Guarded plan leaves empty schema untouched; explicitly confirmed install succeeds and a second apply performs no writes');
  const expected = [...(await readFile(schema,'utf8')).matchAll(/@@map\("([a-z_]+)"\)/g)].map(m => m[1]).sort();
  const actual = (await clean.db.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME <> '_prisma_migrations' AND TABLE_TYPE='BASE TABLE'")).map(r => r.name).sort();
  assert.deepEqual(actual, expected);
  const indexes = await clean.db.query(`SELECT INDEX_NAME AS idx, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payments' AND INDEX_NAME IN ('payments_status_createdAt_idx','payments_status_processedAt_idx') GROUP BY INDEX_NAME ORDER BY INDEX_NAME`);
  assert.deepEqual(indexes.map(x=>x.cols), ['status,createdAt','status,processedAt']);
  pass(`Empty DB + repeated deploy: ${actual.length} application tables, zero Prisma drift`);

  assert.match(seed(clean.url, {env:{NODE_ENV:'production'}, status:1}),/only allowed/);
  seed(clean.url);
  const [seeded] = await clean.db.query("SELECT total,serviceFee,remaining FROM orders WHERE id='demo-order-1'");
  assert.deepEqual([seeded.total,seeded.serviceFee,seeded.remaining], ['285.00','0.00','285.00']);
  const tokens = async () => (await clean.db.query('SELECT qrToken FROM tables ORDER BY id')).map(r => r.qrToken);
  const qrs = await tokens(); assert.equal(qrs.length,12);assert.equal(new Set(qrs).size,12); assert(qrs.every(x => /^[A-Za-z0-9_-]{43}$/.test(x)));
  await clean.db.query("UPDATE orders SET paidTotal=10, remaining=275, status='PARTIALLY_PAID' WHERE id='demo-order-1'");
  seed(clean.url); assert.deepEqual(await tokens(),qrs);
  assert.equal((await clean.db.query("SELECT remaining FROM orders WHERE id='demo-order-1'"))[0].remaining,'275.00');
  assert.equal((await clean.db.query('SELECT COUNT(*) AS n FROM staff_accounts'))[0].n,0n);
  assert.match(preflight(clean.url,1), /Open bill principal/);
  // Same letters under the default DB collation are not necessarily the same recorded currency.
  await clean.db.query("INSERT INTO payments(id,orderId,type,status,amount,currency,provider,idempotencyKey,isTest,processedAt,updatedAt) VALUES ('case-fixture','demo-order-1','AMOUNT_SPLIT','SUCCESS',10,'try','MOCK','case-fixture-key',1,NOW(),NOW())");
  assert.match(preflight(clean.url,1), /Open bill principal/);
  await clean.db.query("UPDATE payments SET currency='TRY' WHERE id='case-fixture'");preflight(clean.url);
  pass('Demo seed: 12 stable random QR tokens, 0 automatic fees or staff credentials; second run preserves partial balances');

  const up = await sandbox('upgrade');
  migrate(up.url, original); await legacyRows(up.db); preflight(up.url);
  // A valid earlier release is a prefix. A known name with modified SQL is not.
  assert.equal(guarded(up.url).pending.length,histories.length-old.length);
  await up.db.query('ALTER TABLE payments ADD INDEX fixture_extra_currency (currency)');
  const heldBack = guarded(up.url,['--apply'],1);assert.equal(heldBack.changeState,'no-target-writes');assert.match(heldBack.reason,/Physical schema differs/);
  assert.equal((await up.db.query('SELECT COUNT(*) n FROM _prisma_migrations'))[0].n,BigInt(old.length));
  await up.db.query('ALTER TABLE payments DROP INDEX fixture_extra_currency');
  const [recorded] = await up.db.query('SELECT id, checksum FROM _prisma_migrations WHERE migration_name=?', [old[0]]);
  await up.db.query("UPDATE _prisma_migrations SET checksum=REPEAT('0',64) WHERE id=?", [recorded.id]);
  assert.match(preflight(up.url,1), /changedMigrationChecksum/);
  assert.equal((await up.db.query('SELECT checksum FROM _prisma_migrations WHERE id=?', [recorded.id]))[0].checksum,'0'.repeat(64));
  await up.db.query('UPDATE _prisma_migrations SET checksum=? WHERE id=?', [recorded.checksum,recorded.id]);
  preflight(up.url);
  await up.db.query("UPDATE payments SET status='PENDING' WHERE id='legacy-p'");
  assert.match(preflight(up.url,1), /unsettled payments/);
  const outstanding = guarded(up.url,['--apply'],1);assert.equal(outstanding.changeState,'no-target-writes');assert.match(outstanding.reason,/unsettled payments/);
  assert.equal((await up.db.query("SELECT status FROM payments WHERE id='legacy-p'"))[0].status,'PENDING');
  await up.db.query("UPDATE payments SET status='SUCCESS' WHERE id='legacy-p'");
  await up.db.query("UPDATE orders SET status='PARTIALLY_PAID', paidTotal=100, remaining=8 WHERE id='legacy-o'");
  assert.match(preflight(up.url,1), /Review open legacy bills/);
  assert.equal((await up.db.query("SELECT remaining FROM orders WHERE id='legacy-o'"))[0].remaining,'8.00');
  await up.db.query("UPDATE orders SET status='PAID', paidTotal=108, remaining=0 WHERE id='legacy-o'");
  await up.db.query("INSERT INTO restaurants(id,name,slug,updatedAt) VALUES ('other-r','Synthetic isolation check','other-fixture',NOW())");
  await up.db.query("UPDATE orders SET restaurantId='other-r' WHERE id='legacy-o'");
  assert.match(preflight(up.url,1),/order-session tenant/);
  await up.db.query("UPDATE orders SET restaurantId='legacy-r', remaining=108 WHERE id='legacy-o'");
  assert.match(preflight(up.url,1),/stored payable balance/);
  await up.db.query("UPDATE orders SET remaining=0 WHERE id='legacy-o'");
  migrate(up.url, frozen);
  await up.db.query("INSERT INTO restaurant_settings (id,restaurantId,updatedAt) VALUES ('legacy-settings','legacy-r',NOW())");
  const [before] = await up.db.query('SELECT serviceFeeValue,isServiceFeeEnabled FROM restaurant_settings');
  assert.deepEqual([before.serviceFeeValue,before.isServiceFeeEnabled],['8.00',1]);
  const upgraded=guarded(up.url,['--apply']);assert.equal(upgraded.state,'applied');assert.equal(upgraded.financialControls,'verified');
  assert.equal(guarded(up.url).state,'current');migrate(up.url); compare(up.url); preflight(up.url); await confirmedHistory(up.db);
  const [settings] = await up.db.query('SELECT serviceFeeValue,isServiceFeeEnabled FROM restaurant_settings');
  assert.deepEqual([settings.serviceFeeValue,settings.isServiceFeeEnabled],['0.00',0]);
  seed(up.url); await confirmedHistory(up.db);
  const pay = (id, ref, paymentId, txid) => up.db.query("INSERT INTO payments (id,orderId,type,status,amount,provider,providerRef,providerPaymentId,providerTransactionId,idempotencyKey,updatedAt) VALUES (?,'legacy-o','FULL_BILL','FAILED',1,'LEGACY',?,?,?,?,NOW())",[id,ref,paymentId,txid,id]);
  await pay('p-case','tokenABCDEFG','PaymentA','TxA');
  await pay('p-case2','tokenABCDEFg','paymentA','txA');
  await assert.rejects(pay('p-dup','TokenABCDEFG','unique-a','unique-b'),{code:'ER_DUP_ENTRY'});
  await assert.rejects(pay('p-dup',null,'PaymentA',null),{code:'ER_DUP_ENTRY'});
  await assert.rejects(pay('p-dup',null,null,'TxA'),{code:'ER_DUP_ENTRY'});
  await pay('p-null-one',null,null,null); await pay('p-null-two',null,null,null);
  assert.equal((await up.db.query("SELECT COUNT(*) AS n FROM tables WHERE qrToken = 'LEGACY-QR-A'"))[0].n,0n);
  pass('Populated three-migration upgrade: original order, payment, tip and allocation retained; old settings disabled; case-sensitive PSP/QR constraints enforced');

  const bad = await sandbox('blocked');
  migrate(bad.url, frozen); await legacyRows(bad.db);
  await bad.db.query("INSERT INTO payments (id,orderId,type,status,amount,provider,providerRef,idempotencyKey,updatedAt) VALUES ('dupe','legacy-o','FULL_BILL','SUCCESS',108,'LEGACY','TokenABCDEFG','dupe',NOW())");
  assert.equal(await duplicateProviderReferenceGroups(bad.db),1); assert.match(preflight(bad.url,1),/Duplicate references/);
  const failure = prisma(bad.url,['migrate','deploy'],{status:1}); assert.match(failure,/P3018|1062/);
  assert.equal((await bad.db.query("SELECT COUNT(*) AS n FROM payments WHERE providerRef='TokenABCDEFG'"))[0].n,2n);
  assert.equal((await bad.db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='payments' AND COLUMN_NAME='requestHash'"))[0].n,0n);
  pass('Duplicate historical provider references: read-only preflight and DDL both refuse; both payment rows remain intact');

  const pushed = await sandbox('untracked'), shadow = await sandbox('shadow');
  // Same physical schema as the old `db push` target, but with no Prisma history table.
  for (const name of [...old,catchup]) prisma(pushed.url,['db','execute','--file',path.join(migrations,name,'migration.sql')]);
  await legacyRows(pushed.db);
  assert.match(preflight(pushed.url,1),/Untracked schema/);
  const options = {env:{MIGRATION_VERIFY_SHADOW:shadow.url}};
  prisma(pushed.url,['migrate','diff','--config',frozen,'--from-config-datasource','--to-migrations',path.join(path.dirname(frozen),'migrations'),'--exit-code'],options);
  for (const name of [...old,catchup]) prisma(pushed.url,['migrate','resolve','--applied',name]);
  migrate(pushed.url); compare(pushed.url); await confirmedHistory(pushed.db);
  pass('Exact untracked legacy schema: refused by default; operator-style full structural comparison + explicit baseline adoption preserves historical receipts');
} finally {
  const failures=[];
  for (const db of clients) { try { await db.end(); } catch (e) { failures.push(e); } }
  for (const name of created) { try { await admin.query(`DROP DATABASE \`${name}\``); } catch (e) { failures.push(e); } }
  await admin.end(); await rm(scratch,{recursive:true,force:true});
  if (failures.length) throw new Error(`Cleanup failed for ${failures.length} newly created fixture resources.`);
}
