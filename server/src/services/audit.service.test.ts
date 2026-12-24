import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuditLogger, sanitizeAuditPayload } from './audit.service.js';
test('operational audit projects state and count, not arbitrary strings, amounts or nested business snapshots', () => {
  assert.deepEqual(
    sanitizeAuditPayload({
      type: 'SEND_NOTE',
      count: 1,
      note: 'secret in a note',
      username: 'Fixture Person',
      ip: '192.0.2.2',
      amount: 101,
      tipMinor: 270,
      email: 'fixture@example.test',
      safe: 'opaque-session',
      before: { status: 'OPEN', safe: 'personal' },
      after: { status: 'RESOLVED', name: 'sample', isActive: true },
      new: { status: 'innocent-looking-secret', name: 'fixture@example.test' },
      groupIds: ['secret'],
    }),
    {
      type: 'SEND_NOTE',
      count: 1,
      before: { status: 'OPEN' },
      after: { status: 'RESOLVED', isActive: true },
    },
  );
  assert.equal(
    sanitizeAuditPayload({
      status: 'ANONYMOUS_SECRET',
      message: 'fixture@example.test',
      fake: { isActive: 'bad' },
    }),
    undefined,
  );
});
test('audit references are server fields, all free text and network details are ignored', async () => {
  let saved: unknown;
  const write = createAuditLogger({
    auditLog: {
      create: async ({ data }: { data: unknown }) => {
        saved = data;
      },
    },
  } as never);
  const requestId = '00000000-0000-4000-8000-000000000001';
  await write({
    action: 'table_action.update',
    entityType: 'TableAction',
    restaurantId: 'restaurant-1',
    actorId: 'staff-1',
    entityId: 'action-1',
    requestId,
    payload: {
      status: 'RESOLVED',
      ip: '192.0.2.4',
      userAgent: 'Fixture Agent',
      orderId: 'opaque',
      message: 'Text',
      safe: 'detail@example.test',
    },
  });
  assert.deepEqual(saved, {
    action: 'table_action.update',
    entityType: 'TableAction',
    restaurantId: 'restaurant-1',
    actorId: 'staff-1',
    entityId: 'action-1',
    payload: { status: 'RESOLVED', requestId },
  });
});
test('operational audit failures do not reveal database errors', async () => {
  const lines: unknown[][] = [],
    before = console.error;
  console.error = (...v: unknown[]) => {
    lines.push(v);
  };
  try {
    const write = createAuditLogger({
      auditLog: {
        create: async () => {
          throw new Error('sensitive DB text');
        },
      },
    } as never);
    await assert.doesNotReject(() => write({ action: 'menu.update', entityType: 'MenuItem' }));
    assert.deepEqual(lines, [['Audit log write failed']]);
  } finally {
    console.error = before;
  }
});
