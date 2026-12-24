import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rootCertificates } from 'node:tls';
import { databaseConnection, databasePoolOptions } from './database-options.js';

test('remote DSNs always request verified TLS from application and CLI, with SNI and no driver redirection', () => {
  const dsn = 'mysql://u:p%40x@db.example.invalid:3308/r%2D1';
  const policy = databaseConnection(dsn);
  assert.equal(new URL(policy.prismaUrl).searchParams.get('sslaccept'), 'strict');
  const options = databasePoolOptions(dsn);
  assert.equal(options.password,'p@x'); assert.equal(options.port,3308); assert.equal(options.database,'r-1');
  assert.deepEqual(options.ssl, { rejectUnauthorized:true, minVersion:'TLSv1.2', host:'db.example.invalid', servername:'db.example.invalid' });
  assert.equal(options.permitRedirect,false);
});
test('local loopback stays usable; explicit strict TLS or a CA still enables it', () => {
  for (const host of ['localhost','127.0.0.1','[::1]']) assert.equal(databasePoolOptions(`mysql://tester@${host}/local`).ssl, undefined);
  assert.equal(databasePoolOptions('mysql://x@[::1]/d').host,'::1');
  assert.deepEqual(databasePoolOptions('mysql://x@127.0.0.1/d?sslaccept=strict').ssl,
    {rejectUnauthorized:true,minVersion:'TLSv1.2',host:'127.0.0.1'});
  for (const host of ['10.0.0.1','localhost.example.invalid','db','[fd12::1]']) assert(databaseConnection(`mysql://x@${host}/d`).tls);
});
test('invalid or ambiguous options cannot silently weaken verification or leak credentials in error messages', () => {
  const prefix='mysql://operator:SECRET_SENTINEL@db.example.invalid/d';
  for (const q of ['?sslaccept=accept_invalid_certs','?sslmode=disable','?sslcert=relative.pem','?sslcert=',
    '?connect_timeout=0','?connection_limit=1000000','?pool_timeout=-5','?socket_timeout=1.5','?connection_limit=1&connection_limit=2','#fragment']) {
    assert.throws(()=>databaseConnection(prefix+q), e=>e instanceof Error && !e.message.includes('SECRET_SENTINEL') && /Invalid DATABASE_URL/.test(e.message));
  }
  assert.throws(()=>databaseConnection(prefix,'0'),/cannot be disabled/);
  for (const raw of ['postgres://u@db/r','mysql://u@db','mysql://u@db/r/x','mysql://u@db/%00','mysql://u@db/%2F','mysql://x%XX@db/r']) assert.throws(()=>databaseConnection(raw),/Invalid DATABASE_URL/);
});
test('driver receives millisecond timeouts/limit and the operator-provided CA file contents, not an ignored path',() => {
  const tmp=mkdtempSync(join(tmpdir(),'odeme-dbca-'));
  try {
    const p=join(tmp,'CA with space.pem'), ca=rootCertificates[0]; writeFileSync(p,ca);
    const url=new URL('mysql://u@db.example.invalid/restaurant?connect_timeout=4&pool_timeout=9&socket_timeout=0&connection_limit=3');url.searchParams.set('sslcert',p);
    const opts=databasePoolOptions(url.href);
    assert.equal(opts.connectTimeout,4000); assert.equal(opts.acquireTimeout,9000); assert.equal(opts.socketTimeout,0); assert.equal(opts.connectionLimit,3);
    assert.ok(typeof opts.ssl==='object'); assert.equal(opts.ssl.rejectUnauthorized,true); assert.equal(String(opts.ssl.ca),ca);
    url.searchParams.set('sslcert',join(tmp,'missing.pem')); assert.throws(()=>databasePoolOptions(url.href), /cannot read the configured CA/);
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});
