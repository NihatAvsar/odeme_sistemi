import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { hashPassword } from '../src/auth/password.js';
import { STAFF_VIEW_HEADER } from '../src/auth/staff-view.js';
import { STAFF_COOKIE, tokenHash } from '../src/auth/tokens.js';

test(
  'a restaurant owner can onboard, reassign and offboard staff; employees rotate their own password',
  {
    skip: process.env.AUTH_INTEGRATION !== '1',
    timeout: 90000,
  },
  async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    assert.equal(process.env.NODE_ENV, 'test');
    assert.equal(url.protocol, 'mysql:');
    assert.ok(['localhost', '[::1]', '127.0.0.1'].includes(url.hostname));
    assert.match(url.pathname, /^\/odeme_(?:team_test|test_[a-z0-9_]+)$/);
    const [{ prisma }, { createApp }] = await Promise.all([
      import('../src/lib/prisma.js'),
      import('../src/app.js'),
    ]);
    const password = 'Owner-' + randomUUID(),
      initial = 'Initial-' + randomUUID(),
      replacement = 'New-' + randomUUID(),
      suffix = randomUUID().slice(0, 8);
    const passwordHash = await hashPassword(password);
    const tenant = async (slug: string) =>
      prisma.restaurant.create({
        data: {
          name: 'Synthetic roster',
          slug: slug + suffix,
          staffAccounts: {
            create: {
              username: 'owner',
              displayName: 'Test sahibi',
              role: 'OWNER',
              passwordHash,
            },
          },
        },
        include: { staffAccounts: { select: { id: true } } },
      });
    const a = await tenant('team-a-'),
      b = await tenant('team-b-');
    const server = createServer(createApp());
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const request = (method: string, path: string, cookie?: string, payload?: unknown, view?: string) =>
      fetch('http://127.0.0.1:' + addr.port + path, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-requested-with': 'restaurant-app',
          connection: 'close',
          origin: process.env.CORS_ORIGIN?.split(',')[0] ?? 'http://localhost:5173',
          ...(cookie ? { cookie } : {}),
          ...(view ? { [STAFF_VIEW_HEADER]: view } : {}),
        },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
    const login = async (restaurantSlug: string, username: string, p: string) => {
      const r = await request('POST', '/api/staff/login', undefined, {
        restaurantSlug,
        username,
        password: p,
      });
      assert.equal(r.status, 200);
      const cookie = r.headers.getSetCookie()[0]?.split(';')[0];
      assert.ok(cookie);
      return cookie;
    };
    const safeFields = ['activeSessions', 'displayName', 'id', 'isActive', 'role', 'username'];
    const list = '/api/admin/staff';
    try {
      const owner = await login(a.slug, 'owner', password),
        other = await login(b.slug, 'owner', password);
      // Include a disabled employee in a different restaurant, then prove the roster is scoped and paginated.
      const hidden = await prisma.staffAccount.create({
        data: {
          username: 'foreign',
          displayName: 'Foreign fixture',
          role: 'WAITER',
          restaurantId: b.id,
          passwordHash,
          isActive: false,
        },
      });
      await prisma.staffAccount.createMany({
        data: Array.from({ length: 32 }, (_, i) => ({
          username: 'waiter' + i.toString().padStart(2, '0'),
          displayName: 'Fixture',
          role: 'WAITER' as const,
          restaurantId: a.id,
          passwordHash,
        })),
      });
      const first = await (await request('GET', list, owner)).json();
      assert.equal(first.people.length, 30);
      assert.ok(first.nextAfter);
      const second = await (await request('GET', list + '?after=' + first.nextAfter, owner)).json();
      assert.equal(second.nextAfter, null);
      assert.equal(new Set([...first.people, ...second.people].map((p) => p.id)).size, 33);
      assert.ok(
        first.people.every((p) => JSON.stringify(Object.keys(p).sort()) === JSON.stringify(safeFields)),
      );
      assert.deepEqual((await (await request('GET', list + '?status=disabled', owner)).json()).people, []);
      assert.equal((await request('GET', list, undefined)).status, 401);
      const person = {
        username: 'deneme',
        displayName: 'Demo Servis',
        role: 'WAITER',
        initialPassword: initial,
        ownerPassword: password,
      };
      // One terminal's displayed owner from A must not create a person or sign out B after
      // switching the cookie to B in a second tab. The view never grants access without the cookie.
      const displayed = [a.id, a.staffAccounts[0].id, 'OWNER'].map(encodeURIComponent).join('/');
      assert.equal((await request('GET', list, owner, undefined, displayed)).status, 200);
      assert.equal((await request('GET', list, undefined, undefined, displayed)).status, 401);
      const stale = await request('POST', list, other, person, displayed);
      assert.equal(stale.status, 409);
      assert.equal((await stale.json()).code, 'STAFF_VIEW_CHANGED');
      assert.equal((await request('POST', '/api/staff/logout', other, {}, displayed)).status, 409);
      assert.equal((await request('GET', '/api/staff/session', other)).status, 200);
      assert.equal(
        await prisma.staffAccount.count({
          where: { restaurantId: b.id, username: 'deneme' },
        }),
        0,
      );
      const inactiveResponse = await request('POST', list, owner, {
        ...person,
        role: 'OWNER',
      });
      assert.equal(inactiveResponse.status, 400);
      assert.equal(
        (
          await request('POST', list, owner, {
            ...person,
            ownerPassword: 'wrong',
          })
        ).status,
        403,
      );
      const created = await request('POST', list, owner, person);
      assert.equal(created.status, 201);
      const fresh = (await created.json()).person;
      assert.deepEqual(Object.keys(fresh).sort(), safeFields);
      assert.equal(fresh.username, 'deneme');
      assert.equal(fresh.activeSessions, 0);
      const staffOne = await login(a.slug, 'deneme', initial),
        staffTwo = await login(a.slug, 'deneme', initial);
      assert.equal((await request('GET', list, staffOne)).status, 403);
      const change = (targetId: string, body: Record<string, unknown>, cookie = owner) =>
        request('POST', list + '/' + targetId + '/access', cookie, {
          ownerPassword: password,
          expectedRole: 'WAITER',
          ...body,
        });
      assert.equal((await change(hidden.id, { action: 'disable' })).status, 404);
      assert.equal((await change(a.staffAccounts[0].id, { action: 'disable' })).status, 404);
      assert.equal((await change(fresh.id, { action: 'disable' }, other)).status, 404);
      assert.equal((await change(fresh.id, { action: 'role', role: 'OWNER' })).status, 400);
      assert.equal((await change(fresh.id, { action: 'role', role: 'CASHIER' })).status, 200);
      assert.equal((await request('GET', '/api/staff/session', staffOne)).status, 401);
      assert.equal((await request('GET', '/api/staff/session', staffTwo)).status, 401);
      assert.equal((await change(fresh.id, { action: 'disable' })).status, 409);
      const cashier = await login(a.slug, 'deneme', initial);
      assert.equal(
        (await (await request('GET', '/api/staff/session', cashier)).json()).staff.role,
        'CASHIER',
      );
      assert.equal(
        (
          await request('POST', '/api/staff/password', cashier, {
            currentPassword: 'no',
            nextPassword: replacement,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request('POST', '/api/staff/password', cashier, {
            currentPassword: initial,
            nextPassword: replacement,
          })
        ).status,
        200,
      );
      assert.equal((await request('GET', '/api/staff/session', cashier)).status, 401);
      const reopened = await login(a.slug, 'deneme', replacement);
      assert.equal((await change(fresh.id, { action: 'revoke', expectedRole: 'CASHIER' })).status, 200);
      assert.equal((await request('GET', '/api/staff/session', reopened)).status, 401);
      const last = await login(a.slug, 'deneme', replacement);
      // A revoked device cannot re-enter, and role change/disable cannot partially leave an active token.
      assert.equal((await change(fresh.id, { action: 'disable', expectedRole: 'CASHIER' })).status, 200);
      assert.equal((await request('GET', '/api/staff/session', last)).status, 401);
      assert.equal(
        (
          await request('POST', '/api/staff/login', undefined, {
            restaurantSlug: a.slug,
            username: 'deneme',
            password: replacement,
          })
        ).status,
        401,
      );
      const end = await (await request('GET', list + '?status=disabled', owner)).json();
      assert.deepEqual(
        end.people.map((p) => p.id),
        [fresh.id],
      );
      assert.equal(end.people[0].activeSessions, 0);
      const localCli = (command: string, next: string) =>
        promisify(execFile)(
          process.execPath,
          ['--import', 'tsx', 'src/cli/staff.ts', command, a.slug, 'deneme'],
          {
            cwd: fileURLToPath(new URL('../', import.meta.url)),
            env: { ...process.env, STAFF_PASSWORD: next },
            encoding: 'utf8',
            timeout: 25_000,
          },
        );
      const recovered = 'Restored-' + randomUUID();
      const intermediate = 'Reset-' + randomUUID();
      await localCli('reset-password', intermediate);
      await assert.rejects(localCli('reactivate', intermediate), { code: 1 });
      assert.equal(
        (
          await prisma.staffAccount.findUniqueOrThrow({
            where: { id: fresh.id },
          })
        ).isActive,
        false,
      );
      const result = await localCli('reactivate', recovered);
      assert.ok(!result.stdout.includes(recovered) && !result.stderr.includes(recovered));
      await login(a.slug, 'deneme', recovered);
      await assert.rejects(localCli('reactivate', 'Another-' + randomUUID()), {
        code: 1,
      });
      const audit = await prisma.auditLog.findMany({
        where: { restaurantId: a.id, entityId: fresh.id },
        orderBy: { createdAt: 'asc' },
      });
      assert.deepEqual(
        audit.map((r) => r.action),
        [
          'staff.create',
          'staff.role',
          'staff.password_change',
          'staff.revoke',
          'staff.disable',
          'staff.reset_password',
          'staff.reactivate',
        ],
      );
      assert.equal(audit[0].actorId, a.staffAccounts[0].id);
      const data = JSON.stringify(audit);
      for (const secret of [
        password,
        initial,
        replacement,
        recovered,
        staffOne,
        tokenHash(staffOne.slice(STAFF_COOKIE.length + 1)),
        'Demo Servis',
        'deneme',
      ])
        assert.ok(!data.includes(secret));
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.auditLog.deleteMany({
        where: { restaurantId: { in: [a.id, b.id] } },
      });
      await prisma.restaurant.deleteMany({
        where: { id: { in: [a.id, b.id] } },
      });
      await prisma.$disconnect();
    }
  },
);
