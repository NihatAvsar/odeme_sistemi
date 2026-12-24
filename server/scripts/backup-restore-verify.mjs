// Real native logical dump/restore of ONLY databases created by this test; not a production backup tool.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { open, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './db-connection.mjs';
import { auditRestoredDatabase } from './restore-audit.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url)), dsn = process.env.ODEME_TEST_ADMIN_URL;
if (!dsn || !['','/'].includes(new URL(dsn).pathname)) throw new Error('Explicit disposable loopback server required via ODEME_TEST_ADMIN_URL, with NO database name.');
const admin = await connect(dsn), created = [], clients = [];
const dir = await mkdtemp(path.join(os.tmpdir(),'odeme-restore-proof-')), suffix = randomBytes(9).toString('hex');
const dumpFile=path.join(dir,'synthetic.sql'), cnf=path.join(dir,'client.cnf');
function command(exe,args,{cwd=root,env=process.env,stdio=['ignore','pipe','pipe']}={}) {
  const r=spawnSync(exe,args,{cwd,env,stdio,encoding:'utf8',timeout:90_000});
  if (r.error || r.status!==0) {
    // Neither option file, dump, random database password, nor seeded QR URLs belong in console output.
    const safe=String(r.error?.code??r.stderr??'').replaceAll(new URL(dsn).password||'__no_pass__','[redacted]');
    throw new Error(`${path.basename(exe)} failed (${r.status??'not started'}): ${safe.slice(-1000)}`);
  }
}
async function fresh(which) {
  const name=`odeme_mig_${suffix}_${which}`;assert.match(name,/^odeme_mig_[0-9a-f]{18}_(source|restore)$/);
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);created.push(name);
  const u=new URL(dsn);u.pathname=`/${name}`;const db=await connect(u.href);clients.push(db);return {name,db,url:u.href};
}
const prisma=(d,args)=>command(process.execPath,['node_modules/prisma/build/index.js',...args],{env:{...process.env,DATABASE_URL:d.url}});
const seed=d=>command(process.execPath,['--import','tsx','src/seed.ts'],{cwd:path.join(root,'server'),env:{...process.env,NODE_ENV:'test',DATABASE_URL:d.url}});
// Quotes only local, explicit CLI option values; no untrusted commands/SQL or shell parsing.
function quoted(value) {if (/[\x00-\x1f]/.test(value)) throw new Error('Unsupported control character in fixture connection option.');return '"'+value.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';}
async function fingerprint(db) {
  const names=(await db.query("SELECT TABLE_NAME AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME")).map(x=>x.n);
  const sha=createHash('sha256');
  for(const table of names) {
    assert.match(table,/^[a-z_]+$/); // repository-owned schema, all tables have primary id
    const rows=await db.query(`SELECT * FROM \`${table}\` ORDER BY id`);
    sha.update(JSON.stringify([table,rows],(_k,v)=>typeof v==='bigint'?v.toString():v)+'\n');
  }
  return sha.digest('hex'); // compare only, never log raw records (includes synthetic QR/session hashes)
}
try {
  const source=await fresh('source'), restore=await fresh('restore');
  const version=String((await source.db.query('SELECT VERSION() AS v'))[0].v), maria=version.includes('MariaDB');
  prisma(source,['migrate','deploy']);seed(source);
  const db=source.db;
  await db.query("UPDATE orders SET status='PARTIALLY_PAID',paidTotal=65,remaining=220 WHERE id='demo-order-1'");
  await db.query("UPDATE order_items SET status='PARTIALLY_PAID',paidQuantity=1 WHERE id='orderitem-1'");
  await db.query("INSERT INTO payments(id,orderId,type,status,amount,tipAmount,provider,idempotencyKey,isTest,processedAt,updatedAt) VALUES ('synthetic-pay','demo-order-1','ITEM_SPLIT','SUCCESS',65,3,'MOCK','synthetic-idempotency',true,NOW(),NOW())");
  await db.query("INSERT INTO payment_allocations(id,paymentId,orderItemId,amount,quantity) VALUES ('synthetic-allocation','synthetic-pay','orderitem-1',65,1)");
  await db.query("INSERT INTO tips(id,paymentId,amount) VALUES ('synthetic-tip','synthetic-pay',3)");
  await db.query("INSERT INTO staff_accounts(id,restaurantId,username,displayName,passwordHash,role,isActive,updatedAt) VALUES ('synthetic-staff','restaurant-demo','fixture-never-login','Synthetic cashier','DISABLED_FIXTURE_NO_CREDENTIAL','CASHIER',0,NOW())");
  await db.query("INSERT INTO staff_sessions(id,staffId,tokenHash,expiresAt) VALUES ('synthetic-expired','synthetic-staff',?,'2001-01-01')",[randomBytes(32).toString('hex')]);
  await db.query("INSERT INTO daily_closing_checks(id,restaurantId,businessDay,requestKey,recordedById,recordedByName,observation,snapshot) VALUES ('synthetic-check','restaurant-demo','2026-01-01','synthetic-close','synthetic-staff','Synthetic cashier',?,?)",[JSON.stringify({cash:6800}),JSON.stringify({testOnly:true,principal:6500,tip:300})]);
  const expected=await fingerprint(db);
  const container=process.env.ODEME_TEST_CONTAINER_ID;
  let optionFile=cnf;
  if (container) {
    if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Invalid ephemeral container id');
    const label=spawnSync('docker',['inspect','--format','{{index .Config.Labels "org.odeme.fixture"}}',container],{encoding:'utf8'});
    const mapping=spawnSync('docker',['port',container,'3306/tcp'],{encoding:'utf8'});
    if(label.status!==0 || label.stdout.trim()!=='migration-proof' || mapping.status!==0 || mapping.stdout.trim()!==`127.0.0.1:${new URL(dsn).port}`) {
      throw new Error('Refusing: container is not the local fixture bound to ODEME_TEST_ADMIN_URL.');
    }
    optionFile='/test-pki/client.cnf'; // prepared specifically for the container by prove-database.sh
  } else {
    const u=new URL(dsn), ca=u.searchParams.get('sslcert'), strict=u.searchParams.get('sslaccept')==='strict'||ca!==null;
    await writeFile(cnf,['[client]','protocol=tcp',`host=${quoted(u.hostname.replace(/^\[|\]$/g,''))}`,`port=${Number(u.port||3306)}`,
      `user=${quoted(decodeURIComponent(u.username))}`,`password=${quoted(decodeURIComponent(u.password))}`,
      ...(ca?[`ssl-ca=${quoted(ca)}`]:[]),...(strict?[maria?'ssl-verify-server-cert=ON':'ssl-mode=VERIFY_IDENTITY']:[]),''].join('\n'),{mode:0o600});
  }
  const native=(bin,args,stdio)=>container?command('docker',['exec','--user','0','-i',container,bin,`--defaults-file=${optionFile}`,...args],{stdio}):command(bin,[`--defaults-file=${optionFile}`,...args],{stdio});
  const file=await open(dumpFile,'wx',0o600);
  try { native(maria?'mariadb-dump':'mysqldump',['--single-transaction','--quick','--no-tablespaces','--skip-lock-tables','--skip-add-drop-table','--skip-add-locks',
    ...(!maria?['--set-gtid-purged=OFF','--column-statistics=0']:[]),source.name],['ignore',file.fd,'pipe']); } finally {await file.close();}
  const sql=await readFile(dumpFile,'utf8');assert(sql.includes('CREATE TABLE'));assert(!/^\s*(?:USE\s|(?:CREATE|DROP)\s+DATABASE)/im.test(sql),'Dump must not switch, create or remove databases');
  await db.query("INSERT INTO audit_logs(id,action,entityType) VALUES ('after-snapshot','synthetic-proof','fixture')");
  assert.notEqual(await fingerprint(db),expected);
  const targetCount=(await restore.db.query('SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()'))[0].n;
  assert.equal(targetCount,0n,'Restore target must still be empty');
  const saved=await open(dumpFile,'r');try{native(maria?'mariadb':'mysql',[restore.name],[saved.fd,'ignore','pipe']);}finally{await saved.close();}
  assert.equal(await fingerprint(restore.db),expected,'Restored table names and all ordered fixture rows including migration history must match');
  prisma(restore,['migrate','status']);prisma(restore,['migrate','diff','--from-config-datasource','--to-schema','prisma/schema.prisma','--exit-code']);
  // Retention check reads only aggregate counts; running it must not change the restored snapshot.
  const counted=spawnSync(process.execPath,['server/scripts/retention-inventory.mjs'],{cwd:root,encoding:'utf8',env:{...process.env,DATABASE_URL:restore.url}});
  assert.equal(counted.status,0);assert.equal(JSON.parse(counted.stdout).expiredStaffSessions,'1');
  prisma(restore,['migrate','deploy']);seed(restore);seed(restore);assert.equal(await fingerprint(restore.db),expected,'Restored fixture must not be reseeded or mutated');
  const [row]=await restore.db.query("SELECT total,paidTotal,remaining FROM orders WHERE id='demo-order-1'");
  assert.deepEqual([row.total,row.paidTotal,row.remaining],['285.00','65.00','220.00']);
  const audited = await auditRestoredDatabase(restore.db);
  assert.deepEqual(audited.findings, []);assert.equal(audited.ok,true);assert.equal(audited.checks.expectedForeignKeys,29);
  assert.equal(await fingerprint(restore.db),expected,'The audit must not change any restored record or migration.');
  console.log('PASS: restored staging audit found all expected migration checksums, 29 FK relationships and consistent per-order money on a read-only snapshot.');
  // Controlled negative fixtures on the private restore copy *only*, after the snapshot/seed proofs.
  await restore.db.query("UPDATE orders SET paidTotal=66,remaining=219 WHERE id='demo-order-1'");
  await restore.db.query("UPDATE tips SET amount=4 WHERE id='synthetic-tip'");
  await restore.db.query("UPDATE _prisma_migrations SET checksum=REPEAT('0',64) WHERE migration_name='20261224000100_catch_up_schema'");
  await restore.db.query("ALTER TABLE menu_items DROP FOREIGN KEY menu_items_categoryId_fkey");
  await restore.db.query("UPDATE menu_items SET categoryId='absent-synthetic-category' WHERE id=(SELECT q.id FROM (SELECT id FROM menu_items ORDER BY id LIMIT 1) q)");
  const brokenSnapshot=await fingerprint(restore.db);
  const rejected=await auditRestoredDatabase(restore.db);
  assert.equal(rejected.ok,false);
  for(const label of ['openBillReceiptMismatch','confirmedTipMismatch','changedMigrationChecksum','missingForeignKey:menu_items.categoryId','orphanedReference:menu_items.categoryId'])assert(rejected.findings.includes(label),label);
  assert.equal(await fingerprint(restore.db),brokenSnapshot,'Diagnostic must never repair/modify a mismatched snapshot.');
  assert(!JSON.stringify(rejected).includes('absent-synthetic-category'));
  console.log('PASS: partial receipt, tip, migration checksum, constraint and orphan mismatches reported without row data or automatic repair.');
  console.log(`PASS: ${maria?'MariaDB':'MySQL'} native dump → separate empty restore; complete snapshot and history match, later write excluded, 2 seed replays unchanged (285.00 total / 65.00 paid / 220.00 remaining; 3.00 separate tip).`);
} finally {
  let incomplete=false;
  try {
    for(const db of clients) { try {await db.end();} catch {incomplete=true;} }
    for(const name of created) { try {await admin.query(`DROP DATABASE \`${name}\``);} catch {incomplete=true;} }
    try {await admin.end();} catch {incomplete=true;}
  } finally { await rm(dir,{recursive:true,force:true}); } // always remove local synthetic dump + credential file
  if(incomplete) throw new Error('Failed to clean up one or more test-created database resources.');
}
