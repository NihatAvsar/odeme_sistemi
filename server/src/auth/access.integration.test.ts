import { checkoutMetadata } from '../services/payment-receipt-owner.js';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { io as createSocket, type Socket } from 'socket.io-client';
import { cookieOptions, createOpaqueToken, GUEST_COOKIE, STAFF_COOKIE, tokenHash } from './tokens.js';
import { hashPassword } from './password.js';

// Disabled by default. Never point an integration fixture at a real restaurant.
test(
  'synthetic staff and guest visits stay separate across HTTP, receipts and realtime',
  { skip: process.env.AUTH_INTEGRATION !== '1', timeout: 90000 },
  async (t) => {
    const dbUrl = new URL(process.env.DATABASE_URL ?? '');
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(dbUrl.hostname));
    assert.match(dbUrl.pathname, /^\/odeme_(?:team_test|test_[a-z0-9_]+)$/);
    assert.equal(process.env.NODE_ENV, 'test');
    const [{ createApp }, { prisma }, { realtimeGateway }, { purgeExpiredSessions }] = await Promise.all([
      import('../app.js'),
      import('../lib/prisma.js'),
      import('../lib/realtime.js'),
      import('./maintenance.js'),
    ]);
    const server = createServer(createApp());
    realtimeGateway.attach(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No loopback address');
    const base = 'http://127.0.0.1:' + addr.port,
      sockets: Socket[] = [];
    const suffix = randomUUID().slice(0, 8),
      passwd = 'Local-' + randomUUID(),
      passwordHash = await hashPassword(passwd);
    const origin = process.env.CORS_ORIGIN?.split(',')[0] ?? 'http://localhost:5173';
    const req = (
      path: string,
      method = 'GET',
      body?: unknown,
      cookie?: string,
      marker = true,
      customOrigin = origin,
    ) =>
      fetch(base + path, {
        method,
        headers: {
          origin: customOrigin,
          ...(marker ? { 'x-requested-with': 'restaurant-app' } : {}),
          ...(cookie ? { cookie } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const toCookie = (r: Response) => r.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const connect = async (kind: 'guest' | 'staff', cookie: string) => {
      const s = createSocket(base, {
        auth: { kind },
        extraHeaders: { cookie, origin },
        transports: ['websocket'],
        reconnection: false,
        autoConnect: false,
      });
      sockets.push(s);
      const wait = new Promise<void>((ok, no) => {
        s.once('connect', ok);
        s.once('connect_error', no);
      });
      s.connect();
      await wait;
      return s;
    };
    const recv = (s: Socket, event: string) =>
      new Promise<unknown>((ok, no) => {
        const timer = setTimeout(() => no(new Error('Timed out: ' + event)), 4000);
        s.once(event, (p) => {
          clearTimeout(timer);
          ok(p);
        });
      });
    const tenant = async (label: string) => {
      const slug = 'auth-' + label + '-' + suffix,
        qr = createOpaqueToken();
      const row = await prisma.restaurant.create({
        data: {
          name: 'Fixture ' + label,
          slug,
          tables: { create: { code: '12', qrToken: qr } },
          staffAccounts: {
            create: { username: 'manager', displayName: 'Fixture manager', role: 'OWNER', passwordHash },
          },
        },
        include: { tables: true },
      });
      return { id: row.id, slug, qr, tableId: row.tables[0].id };
    };
    const a = await tenant('a'),
      b = await tenant('b');
    await prisma.staffAccount.createMany({
      data: (['WAITER', 'KITCHEN', 'CASHIER'] as const).map((role) => ({
        restaurantId: a.id,
        username: role.toLowerCase(),
        displayName: role,
        role,
        passwordHash,
      })),
    });
    const login = async (slug: string, username = 'manager') => {
      const r = await req('/api/staff/login', 'POST', { restaurantSlug: slug, username, password: passwd });
      assert.equal(r.status, 200);
      const result = (await r.json()) as {
        staff: { username: string; passwordHash?: unknown };
        token?: unknown;
      };
      assert.equal(result.staff.username, username);
      assert.equal(result.staff.passwordHash, undefined);
      assert.equal(result.token, undefined);
      const header = r.headers.getSetCookie()[0];
      assert.match(header, /HttpOnly/i);
      assert.match(header, /SameSite=Strict/i);
      return toCookie(r);
    };
    const visit = async (qr: string) => {
      const r = await req('/api/tables/' + qr);
      assert.equal(r.status, 200);
      assert.match(r.headers.getSetCookie()[0], /HttpOnly/i);
      const body = (await r.json()) as { session: { id: string } };
      return { cookie: toCookie(r), visitId: body.session.id };
    };
    const order = async (restaurantId: string, sessionId: string) =>
      prisma.order.create({ data: { restaurantId, sessionId, total: 10, remaining: 10, subtotal: 10 } });
    try {
      assert.equal(
        (
          await req(
            '/api/staff/login',
            'POST',
            { restaurantSlug: a.slug, username: 'manager', password: passwd },
            undefined,
            false,
          )
        ).status,
        403,
      );
      assert.equal((await req('/api/admin/tables')).status, 401);
      assert.equal(
        (
          await req('/api/staff/login', 'POST', {
            restaurantSlug: a.slug,
            username: 'manager',
            password: 'incorrect',
          })
        ).status,
        401,
      );
      const [ownerA, ownerB, waiter, kitchen, cashier] = await Promise.all([
        login(a.slug),
        login(b.slug),
        login(a.slug, 'waiter'),
        login(a.slug, 'kitchen'),
        login(a.slug, 'cashier'),
      ]);
      await t.test('roles and tenant table/menus/settings/reports are server-scoped', async () => {
        for (const [cookie, target] of [
          [ownerA, a],
          [ownerB, b],
        ] as const) {
          const r = await req('/api/admin/tables', 'GET', undefined, cookie);
          assert.equal(r.status, 200);
          assert.deepEqual(
            ((await r.json()) as Array<{ id: string }>).map((x) => x.id),
            [target.tableId],
          );
        }
        const stored = await prisma.staffSession.findUnique({
          where: { tokenHash: tokenHash(ownerA.slice(STAFF_COOKIE.length + 1)) },
        });
        assert.ok(stored);
        assert.equal((await req('/api/admin/tables/' + b.tableId, 'GET', undefined, ownerA)).status, 404);
        assert.equal(
          (await req('/api/admin/tables/' + b.tableId + '/status', 'PATCH', { status: 'RESERVED' }, ownerA))
            .status,
          404,
        );
        assert.equal(
          (await req('/api/admin/tables', 'POST', { restaurantId: b.id, count: 1 }, ownerA)).status,
          403,
        );
        assert.equal((await req('/api/admin/menu', 'GET', undefined, waiter)).status, 403);
        assert.equal((await req('/api/admin/settings', 'GET', undefined, kitchen)).status, 403);
        assert.equal((await req('/api/admin/kitchen/tickets', 'GET', undefined, kitchen)).status, 200);
        assert.equal((await req('/api/admin/reports/summary', 'GET', undefined, cashier)).status, 200);
        assert.equal((await req('/api/admin/reports/summary', 'GET', undefined, waiter)).status, 403);
        assert.equal(
          (await req('/api/admin/tables/' + a.tableId + '/cash-settle', 'POST', {}, waiter)).status,
          403,
        );
        const report = (await (await req('/api/admin/settings', 'GET', undefined, ownerA)).json()) as {
          restaurantId: string;
        };
        assert.equal(report.restaurantId, a.id);
      });
      await t.test(
        'concurrent owner QR batches allocate unique codes and overflow rolls back the entire request',
        async () => {
          const result = await Promise.all(
            [1, 2].map(() => req('/api/admin/tables', 'POST', { count: 2, startCode: 1 }, ownerA)),
          );
          assert.ok(result.every((r) => r.status === 201));
          const codes = await prisma.table.findMany({
            where: { restaurantId: a.id },
            select: { code: true, qrToken: true },
          });
          assert.equal(codes.length, 5);
          assert.equal(new Set(codes.map((x) => x.code)).size, 5);
          assert.equal(
            (await req('/api/admin/tables', 'POST', { count: 2, startCode: 999999 }, ownerA)).status,
            400,
          );
          assert.equal(await prisma.table.count({ where: { restaurantId: a.id, code: '999999' } }), 0);
        },
      );
      assert.equal((await req('/api/tables/12')).status, 404);
      assert.equal((await req('/api/tables/' + a.qr, 'GET', undefined, undefined, false)).status, 403);
      const [ga, ga2, gb] = await Promise.all([visit(a.qr), visit(a.qr), visit(b.qr)]);
      assert.equal(ga.visitId, ga2.visitId);
      assert.notEqual(ga.visitId, gb.visitId);
      assert.ok(ga.cookie.startsWith(GUEST_COOKIE + '='));
      const [oa, ob] = await Promise.all([order(a.id, ga.visitId), order(b.id, gb.visitId)]);
      const grant = await prisma.tableGuestSession.findUniqueOrThrow({
        where: { tokenHash: tokenHash(ga.cookie.slice(GUEST_COOKIE.length + 1)) },
      });
      const pa = await prisma.payment.create({
        data: {
          orderId: oa.id,
          type: 'FULL_BILL',
          amount: 10,
          provider: 'fixture',
          requestHash: 'a'.repeat(64),
          metadata: checkoutMetadata('BOUND', grant.id),
          idempotencyKey: randomUUID(),
        },
      });
      await t.test('QR table visit protects the adisyon and non-financial actions', async () => {
        assert.equal((await req('/api/orders/' + oa.id, 'GET', undefined, ga.cookie)).status, 200);
        assert.equal((await req('/api/orders/' + ob.id, 'GET', undefined, ga.cookie)).status, 404);
        assert.equal((await req('/api/orders/' + ob.id)).status, 401);
        assert.equal(
          (await req('/api/tables/' + b.qr + '/actions', 'POST', { type: 'CALL_WAITER' }, ga.cookie)).status,
          404,
        );
        const call = await req(
          '/api/tables/' + a.qr + '/actions',
          'POST',
          { type: 'REQUEST_BILL' },
          ga.cookie,
        );
        assert.equal(call.status, 201);
        const action = (await call.json()) as { id: string };
        assert.equal(
          (await req('/api/admin/table-actions/' + action.id, 'PATCH', { status: 'RESOLVED' }, ownerB))
            .status,
          404,
        );
        assert.equal(
          (await req('/api/admin/table-actions/' + action.id, 'PATCH', { status: 'RESOLVED' }, waiter))
            .status,
          200,
        );
        const completed = await prisma.tableAction.findUniqueOrThrow({ where: { id: action.id } });
        assert.equal(completed.status, 'RESOLVED');
        assert.ok(completed.resolvedAt);
        for (const status of ['OPEN', 'ACKNOWLEDGED', 'CANCELLED']) {
          const stale = await req('/api/admin/table-actions/' + action.id, 'PATCH', { status }, ownerA);
          assert.equal(stale.status, 409);
          assert.equal((await stale.json() as { code: string }).code, 'TABLE_ACTION_CHANGED');
        }
        assert.equal((await req('/api/admin/table-actions/' + action.id, 'PATCH', { status: 'RESOLVED' }, ownerA)).status, 200);
        const unchanged = await prisma.tableAction.findUniqueOrThrow({ where: { id: action.id } });
        assert.deepEqual(unchanged, completed);
        assert.equal(await prisma.auditLog.count({ where: { entityId: action.id, action: 'table_action.update' } }), 1);
        assert.equal(await prisma.payment.count({ where: { orderId: oa.id } }), 1);
        const row = await prisma.order.findUniqueOrThrow({ where: { id: oa.id } });
        assert.equal(Number(row.paidTotal), 0);
      });
      await t.test('competing staff terminal decisions commit once and never overwrite the winner', async () => {
        const call = await req('/api/tables/' + a.qr + '/actions', 'POST', { type: 'CALL_WAITER' }, ga.cookie);
        assert.equal(call.status, 201);
        const action = await call.json() as { id: string };
        const path = '/api/admin/table-actions/' + action.id;
        const responses = await Promise.all([
          req(path, 'PATCH', { status: 'RESOLVED' }, ownerA),
          req(path, 'PATCH', { status: 'CANCELLED' }, cashier),
        ]);
        assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
        const winner = await responses.find(r => r.status === 200)!.json() as { status: string; resolvedBy: string; resolvedAt: string };
        const conflict = await responses.find(r => r.status === 409)!.json() as { code: string };
        assert.equal(conflict.code, 'TABLE_ACTION_CHANGED');
        const saved = await prisma.tableAction.findUniqueOrThrow({ where: { id: action.id } });
        assert.equal(saved.status, winner.status);
        assert.equal(saved.resolvedBy, winner.resolvedBy);
        assert.equal(saved.resolvedAt?.toISOString(), winner.resolvedAt);
        const audit = await prisma.auditLog.findMany({ where: { entityId: action.id, action: 'table_action.update' } });
        assert.equal(audit.length, 1);
        assert.equal(audit[0].actorId, saved.resolvedBy);
        assert.equal(await prisma.payment.count({ where: { orderId: oa.id } }), 1);
      });
      await t.test('table action retries are atomic and previous visits never expose or block notes', async () => {
        const qr = createOpaqueToken();
        const table = await prisma.table.create({ data: { restaurantId: a.id, code: '901', qrToken: qr } });
        const post = (cookie: string, type: string, message?: string) =>
          req('/api/tables/' + qr + '/actions', 'POST', { type, message }, cookie);
        const old = await visit(qr);
        const oldNote = 'previous visit private fixture';
        const first = await post(old.cookie, 'SEND_NOTE', oldNote);
        assert.equal(first.status, 201);
        const oldAction = await first.json() as { id: string; sessionId: string };
        assert.equal(oldAction.sessionId, old.visitId);
        // A closed, non-financial visit with an unfinished service note is a valid historical state.
        await prisma.tableSession.update({ where: { id: old.visitId }, data: { status: 'CLOSED', closedAt: new Date() } });
        assert.equal((await post(old.cookie, 'SEND_NOTE', 'stale visitor')).status, 404);
        const [current, secondPhone] = await Promise.all([visit(qr), visit(qr)]);
        assert.notEqual(current.visitId, old.visitId);
        assert.equal(current.visitId, secondPhone.visitId);
        const newNote = 'current visit fixture';
        const newResult = await post(current.cookie, 'SEND_NOTE', newNote);
        assert.equal(newResult.status, 201);
        const newAction = await newResult.json() as { id: string; sessionId: string };
        assert.equal(newAction.sessionId, current.visitId);
        assert.notEqual(newAction.id, oldAction.id);
        const conflict = await post(secondPhone.cookie, 'SEND_NOTE', 'different note');
        assert.equal(conflict.status, 409);
        const conflictBody = await conflict.text();
        assert.equal(JSON.parse(conflictBody).code, 'TABLE_ACTION_ALREADY_OPEN');
        assert.ok(conflictBody.includes('Yeni notunuz iletilmedi'));
        for (const secret of [oldNote, newNote, newAction.id, oldAction.id, qr]) assert.ok(!conflictBody.includes(secret));
        const calls = await Promise.all([
          post(current.cookie, 'CALL_WAITER'), post(secondPhone.cookie, 'CALL_WAITER'),
        ]);
        assert.deepEqual(calls.map(r => r.status).sort(), [201, 409]);
        const call = await calls.find(r => r.status === 201)!.json() as { id: string; sessionId: string };
        assert.equal(call.sessionId, current.visitId);
        assert.equal(await prisma.tableAction.count({
          where: { restaurantId: a.id, tableId: table.id, sessionId: current.visitId, type: 'CALL_WAITER' },
        }), 1);
        assert.equal(await prisma.auditLog.count({ where: { entityId: call.id, action: 'table_action.create' } }), 1);
        assert.equal((await prisma.tableAction.findUniqueOrThrow({ where: { id: oldAction.id } })).message, oldNote);
        assert.equal(await prisma.order.count({ where: { sessionId: current.visitId } }), 0);
      });
      await t.test(
        'customer names and note bodies remain solely in their business records, not operational audit',
        async () => {
          const note = 'fixture-only secret under a harmless label; person@example.test',
            name = 'Fixture Person';
          const r = await req(
            '/api/tables/' + a.qr + '/actions',
            'POST',
            { type: 'SEND_NOTE', message: note },
            ga.cookie,
          );
          assert.equal(r.status, 201);
          const line = (await r.json()) as { id: string };
          const ev = await prisma.auditLog.findFirstOrThrow({
            where: { entityType: 'TableAction', entityId: line.id, action: 'table_action.create' },
          });
          assert.equal(ev.actorId, null);
          assert.equal(JSON.stringify(ev.payload).includes(note), false);
          assert.equal(JSON.stringify(ev.payload).includes('127.0.0.1'), false);
          const menu = await prisma.menuItem.create({
            data: { restaurantId: a.id, name: 'Fixture dish', price: 10 },
          });
          const request = await req(
            '/api/order-requests',
            'POST',
            { tableId: a.qr, requestedBy: name, note, items: [{ menuItemId: menu.id, quantity: 1 }] },
            ga.cookie,
          );
          assert.equal(request.status, 201);
          const placed = (await request.json()) as { id: string };
          const saved = await prisma.orderRequest.findUniqueOrThrow({ where: { id: placed.id } });
          assert.equal(saved.requestedBy, name);
          assert.equal(saved.note, note);
          const event = await prisma.auditLog.findFirstOrThrow({
            where: { entityId: placed.id, action: 'order_request.create' },
          });
          assert.equal(event.actorId, null);
          assert.equal(JSON.stringify(event).includes(name), false);
          assert.equal(JSON.stringify(event).includes('example.test'), false);
        },
      );
      const [staffA, staffB, guestA] = await Promise.all([
        connect('staff', ownerA),
        connect('staff', ownerB),
        connect('guest', ga.cookie),
      ]);
      await t.test(
        'realtime keeps tenant staff notifications distinct from public menu notices',
        async () => {
          const guestEvents: string[] = [],
            staffBEvents: string[] = [];
          guestA.on('table.action.created', () => guestEvents.push('staff-only'));
          staffB.on('table.action.created', () => staffBEvents.push('other-tenant'));
          const own = recv(staffA, 'table.action.created');
          const notice = { restaurantId: a.id, tableId: a.tableId, actionId: 'fixture', type: 'CALL_WAITER' };
          realtimeGateway.emitToRestaurant(a.id, 'table.action.created', notice);
          assert.deepEqual(await own, notice);
          const menu = recv(guestA, 'menu.updated');
          realtimeGateway.emitToRestaurant(a.id, 'menu.updated', { restaurantId: a.id });
          await menu;
          assert.deepEqual(guestEvents, []);
          assert.deepEqual(staffBEvents, []);
        },
      );
      await t.test('committed table batches and reservation changes notify only eligible restaurant staff', async () => {
        const kitchenA = await connect('staff', kitchen);
        const waitA = await connect('staff', waiter);
        const unwanted: string[] = [];
        for (const socket of [staffB, guestA, kitchenA]) {
          socket.on('tables.created', () => unwanted.push('tables.created'));
          socket.on('table.updated', () => unwanted.push('table.updated'));
        }
        const onCreate = recv(waitA, 'tables.created');
        const created = await req('/api/admin/tables', 'POST', { count: 1, startCode: 1234 }, ownerA);
        assert.equal(created.status, 201);
        const { tables: [fresh] } = (await created.json()) as { tables: Array<{ id: string; code: string }> };
        assert.equal(fresh.code, '1234');
        assert.deepEqual(await onCreate, { restaurantId: a.id, count: 1 });
        assert.equal((await prisma.table.findUniqueOrThrow({ where: { id: fresh.id } })).status, 'AVAILABLE');

        const observed: unknown[] = [];
        staffA.on('table.updated', p => observed.push(p));
        const onReserve = Promise.all([recv(waitA, 'table.updated'), recv(staffA, 'table.updated')]);
        assert.equal((await req('/api/admin/tables/' + fresh.id + '/status', 'PATCH', { status: 'RESERVED' }, ownerA)).status, 200);
        assert.deepEqual(await onReserve, [waitA, staffA].map(() => ({ tableId: fresh.id, status: 'RESERVED' })));
        assert.equal((await prisma.table.findUniqueOrThrow({ where: { id: fresh.id } })).status, 'RESERVED');
        assert.equal((await req('/api/admin/tables/' + fresh.id + '/status', 'PATCH', { status: 'AVAILABLE' }, ownerB)).status, 404);
        assert.equal((await req('/api/admin/tables/' + a.tableId + '/status', 'PATCH', { status: 'RESERVED' }, ownerA)).status, 409);
        const onRelease = Promise.all([recv(waitA, 'table.updated'), recv(staffA, 'table.updated')]);
        assert.equal((await req('/api/admin/tables/' + fresh.id + '/status', 'PATCH', { status: 'AVAILABLE' }, waiter)).status, 200);
        assert.deepEqual(await onRelease, [waitA, staffA].map(() => ({ tableId: fresh.id, status: 'AVAILABLE' })));
        assert.equal((await prisma.table.findUniqueOrThrow({ where: { id: fresh.id } })).status, 'AVAILABLE');
        // Verify no extra events, then allow asynchronous audience checks to finish.
        assert.deepEqual(observed, [{ tableId: fresh.id, status: 'RESERVED' }, { tableId: fresh.id, status: 'AVAILABLE' }]);
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.deepEqual(unwanted, []);
        waitA.disconnect();
        kitchenA.disconnect();
      });
      await t.test('receipts stay readable for the same closed visit only', async () => {
        await prisma.tableSession.update({
          where: { id: ga.visitId },
          data: { status: 'CLOSED', closedAt: new Date() },
        });
        const own = await req('/api/payments/' + pa.id + '/status', 'GET', undefined, ga.cookie);
        assert.equal(own.status, 200);
        assert.equal(
          (await req('/api/payments/' + pa.id + '/status', 'GET', undefined, gb.cookie)).status,
          404,
        );
        assert.equal(
          (await req('/api/payments/' + pa.id + '/status', 'GET', undefined, ga2.cookie)).status,
          404,
        );
      });
      await t.test('logout, expiry and staff disable revoke server-side access', async () => {
        assert.equal((await req('/api/staff/logout', 'POST', {}, ownerA)).status, 200);
        assert.equal((await req('/api/staff/session', 'GET', undefined, ownerA)).status, 401);
        await prisma.staffAccount.update({
          where: { restaurantId_username: { restaurantId: a.id, username: 'waiter' } },
          data: { isActive: false },
        });
        assert.equal((await req('/api/staff/session', 'GET', undefined, waiter)).status, 401);
        await prisma.staffSession.update({
          where: { tokenHash: tokenHash(kitchen.slice(STAFF_COOKIE.length + 1)) },
          data: { expiresAt: new Date(0) },
        });
        assert.equal((await req('/api/staff/session', 'GET', undefined, kitchen)).status, 401);
        await prisma.tableGuestSession.update({
          where: { tokenHash: tokenHash(ga.cookie.slice(GUEST_COOKIE.length + 1)) },
          data: { expiresAt: new Date(0) },
        });
        assert.equal((await req('/api/orders/' + oa.id, 'GET', undefined, ga.cookie)).status, 401);
        const purge = await purgeExpiredSessions();
        assert.ok(purge.staff >= 1);
        assert.ok(purge.guest >= 1);
        assert.equal(cookieOptions('staff').httpOnly, true);
        assert.equal(cookieOptions('guest').path, '/');
      });
      await t.test(
        'operator CLI creates an individual account, resets credentials, disables it and rotates a QR',
        async () => {
          const cli = (file: string, args: string[], password?: string) =>
            execFileSync(
              process.execPath,
              ['--import', 'tsx', fileURLToPath(new URL('../cli/' + file, import.meta.url)), ...args],
              {
                cwd: fileURLToPath(new URL('../../', import.meta.url)),
                env: { ...process.env, STAFF_PASSWORD: password ?? '' },
                encoding: 'utf8',
                timeout: 15000,
              },
            );
          cli('staff.ts', ['create', a.slug, 'operator', 'CASHIER', 'Fixture operator'], passwd);
          const old = await login(a.slug, 'operator'),
            nextPassword = 'Reset-' + randomUUID();
          cli('staff.ts', ['reset-password', a.slug, 'operator'], nextPassword);
          assert.equal((await req('/api/staff/session', 'GET', undefined, old)).status, 401);
          const fresh = await req('/api/staff/login', 'POST', {
            restaurantSlug: a.slug,
            username: 'operator',
            password: nextPassword,
          });
          assert.equal(fresh.status, 200);
          const freshCookie = toCookie(fresh);
          cli('staff.ts', ['disable', a.slug, 'operator']);
          assert.equal((await req('/api/staff/session', 'GET', undefined, freshCookie)).status, 401);
          cli('rotate-qr.ts', [b.slug, '12', '--confirm']);
          assert.equal((await req('/api/tables/' + b.qr)).status, 404);
          assert.equal((await req('/api/orders/' + ob.id, 'GET', undefined, gb.cookie)).status, 401);
          const rotated = await prisma.table.findUniqueOrThrow({
            where: { id: b.tableId },
            select: { qrToken: true },
          });
          assert.notEqual(rotated.qrToken, b.qr);
          assert.equal((await req('/api/tables/' + rotated.qrToken)).status, 200);
        },
      );
    } finally {
      for (const socket of sockets) socket.disconnect();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await prisma.restaurant.deleteMany({ where: { id: { in: [a.id, b.id] } } });
      await prisma.$disconnect();
    }
  },
);
