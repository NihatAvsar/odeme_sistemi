import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceTableAction, tableActionTransition } from './table-action-transition.js';
import type { TableActionStatus } from '@prisma/client';

const states = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CANCELLED'] as const;
test('every table action transition is explicit; terminal and backward changes are rejected', () => {
  const matrix = [
    ['unchanged', 'advance', 'advance', 'advance'],
    ['conflict', 'unchanged', 'advance', 'advance'],
    ['conflict', 'conflict', 'unchanged', 'conflict'],
    ['conflict', 'conflict', 'conflict', 'unchanged'],
  ];
  states.forEach((from, i) => states.forEach((to, j) =>
    assert.equal(tableActionTransition(from, to), matrix[i][j], from + ' → ' + to)));
});

function fixture(initial: TableActionStatus = 'OPEN') {
  let row = { id: 'request-1', restaurantId: 'restaurant-1', status: initial, resolvedAt: null as Date | null, resolvedBy: null as string | null };
  let attempted = 0;
  const tableAction = {
    findUnique: async ({ where }: { where: { id: string; restaurantId: string } }) =>
      where.id === row.id && where.restaurantId === row.restaurantId ? { ...row } : null,
    findUniqueOrThrow: async () => ({ ...row }),
    updateMany: async ({ where, data }: { where: { id: string; restaurantId: string; status: TableActionStatus }; data: { status: TableActionStatus; resolvedAt: Date | null; resolvedBy: string } }) => {
      attempted++;
      if (where.id !== row.id || where.restaurantId !== row.restaurantId || where.status !== row.status)
        return { count: 0 };
      row = { ...row, ...data };
      return { count: 1 };
    },
  };
  const db = { tableAction, $transaction: async (run: (tx: { tableAction: typeof tableAction }) => Promise<unknown>) => run({ tableAction }) };
  return { db: db as never, row: () => row, attempts: () => attempted };
}
const input = { id: 'request-1', restaurantId: 'restaurant-1', actorId: 'staff-1' };
test('CAS preserves one winner, no-op retries preserve actor and completion time', async () => {
  const f = fixture();
  const results = await Promise.all([
    advanceTableAction(f.db, { ...input, status: 'RESOLVED' }),
    advanceTableAction(f.db, { ...input, actorId: 'staff-2', status: 'CANCELLED' }),
  ]);
  assert.deepEqual(results.map(r => r.kind), ['changed', 'conflict']);
  const first = { ...f.row() };
  assert.equal(first.status, 'RESOLVED');
  assert.equal(first.resolvedBy, 'staff-1');
  assert.ok(first.resolvedAt instanceof Date);
  assert.equal((await advanceTableAction(f.db, { ...input, actorId: 'staff-2', status: 'RESOLVED' })).kind, 'unchanged');
  assert.equal((await advanceTableAction(f.db, { ...input, status: 'ACKNOWLEDGED' })).kind, 'conflict');
  assert.equal((await advanceTableAction(f.db, { ...input, restaurantId: 'wrong', status: 'RESOLVED' })).kind, 'missing');
  assert.deepEqual(f.row(), first);
  assert.equal(f.attempts(), 2);
});

test('unexpected database errors propagate rather than being reported as a harmless race', async () => {
  const failure = new Error('fixture network failure');
  const tableAction = { findUnique: async () => ({ status: 'OPEN' }), updateMany: async () => { throw failure; } };
  const db = { tableAction, $transaction: async (run: (tx: { tableAction: typeof tableAction }) => Promise<unknown>) => run({ tableAction }) };
  await assert.rejects(advanceTableAction(db as never, { ...input, status: 'RESOLVED' }), e => e === failure);
});
