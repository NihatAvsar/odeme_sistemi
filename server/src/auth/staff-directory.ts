import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import type { listDirectoryQuery, createCoworker, changeCoworker } from './staff-directory-input.js';
import { prisma } from '../lib/prisma.js';
import { hashPassword, verifyPassword } from './password.js';
import { readCookieToken, STAFF_COOKIE, tokenHash } from './tokens.js';
import type { StaffIdentity } from './staff-session.js';

export const rosterFields = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  isActive: true,
} as const;

export async function listStaff(actor: StaffIdentity, input: z.infer<typeof listDirectoryQuery>) {
  const pageSize = 30;
  const rows = await prisma.staffAccount.findMany({
    where: {
      restaurantId: actor.restaurantId,
      ...(input.status === 'all' ? {} : { isActive: input.status === 'active' }),
      ...(input.after ? { username: { gt: input.after } } : {}),
    },
    select: {
      ...rosterFields,
      _count: { select: { sessions: { where: { expiresAt: { gt: new Date() } } } } },
    },
    orderBy: { username: 'asc' },
    take: pageSize + 1,
  });
  const page = rows
    .slice(0, pageSize)
    .map(({ _count, ...person }) => ({ ...person, activeSessions: _count.sessions }));
  return { people: page, nextAfter: rows.length > pageSize ? page[page.length - 1].username : null };
}

export class DirectoryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const unauthenticated = () =>
  new DirectoryError(
    403,
    'OWNER_AUTH_REQUIRED',
    'İşlem onaylanamadı. İşletme sahibi parolanızı ve oturumunuzu kontrol edin.',
  );
const notFound = () =>
  new DirectoryError(
    404,
    'STAFF_TARGET_UNAVAILABLE',
    'Bu işletmede yönetilebilir bir personel kaydı bulunamadı.',
  );

// Expensive password work stays outside the transaction. Before any write, lock the account
// and recheck its credentials, role, tenant and the exact still-valid session in the transaction.
async function confirmOwner(actor: StaffIdentity, cookie: string | undefined, password: string) {
  if (actor.role !== 'OWNER') throw unauthenticated();
  const token = readCookieToken(cookie, STAFF_COOKIE);
  if (!token) throw unauthenticated();
  const account = await prisma.staffAccount.findFirst({
    where: { id: actor.id, restaurantId: actor.restaurantId, isActive: true, role: 'OWNER' },
    select: { passwordHash: true },
  });
  if (!(await verifyPassword(password, account?.passwordHash)) || !account) throw unauthenticated();
  return { passwordHash: account.passwordHash, sessionDigest: tokenHash(token) };
}
type OwnerProof = Awaited<ReturnType<typeof confirmOwner>>;
async function lockOwner(tx: Prisma.TransactionClient, actor: StaffIdentity, proof: OwnerProof) {
  const matches = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT s.id FROM staff_accounts a JOIN staff_sessions s ON s.staffId = a.id
    WHERE a.id = ${actor.id} AND a.restaurantId = ${actor.restaurantId} AND a.role = 'OWNER'
      AND a.isActive = true AND BINARY a.passwordHash = ${proof.passwordHash}
      AND s.tokenHash = ${proof.sessionDigest} AND s.expiresAt > ${new Date()} FOR UPDATE`;
  if (matches.length !== 1) throw unauthenticated();
}
// Audit only immutable staff IDs and enumerated role/state. No username, display name, session token,
// request payload or password. An unlogged access change must roll back, not partially succeed.
function auditChange(
  tx: Prisma.TransactionClient,
  actor: StaffIdentity,
  id: string,
  action: 'create' | 'disable' | 'role' | 'revoke',
  detail: Prisma.InputJsonObject,
) {
  return tx.auditLog.create({
    data: {
      restaurantId: actor.restaurantId,
      actorId: actor.id,
      entityType: 'StaffAccount',
      entityId: id,
      action: 'staff.' + action,
      payload: detail,
    },
    select: { id: true },
  });
}
export async function addStaff(
  actor: StaffIdentity,
  cookie: string | undefined,
  input: z.infer<typeof createCoworker>,
) {
  const proof = await confirmOwner(actor, cookie, input.ownerPassword);
  const passwordHash = await hashPassword(input.initialPassword);
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, actor, proof);
    const person = await tx.staffAccount.create({
      data: {
        restaurantId: actor.restaurantId,
        username: input.username,
        displayName: input.displayName,
        role: input.role,
        passwordHash,
      },
      select: rosterFields,
    });
    await auditChange(tx, actor, person.id, 'create', { role: person.role });
    return { ...person, activeSessions: 0 };
  });
}
export async function updateStaff(
  actor: StaffIdentity,
  cookie: string | undefined,
  id: string,
  input: z.infer<typeof changeCoworker>,
) {
  const proof = await confirmOwner(actor, cookie, input.ownerPassword);
  return prisma.$transaction(async (tx) => {
    await lockOwner(tx, actor, proof);
    // Owner accounts (including oneself) can neither be changed nor created from the web panel.
    const target = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM staff_accounts
      WHERE id = ${id} AND restaurantId = ${actor.restaurantId} AND role <> 'OWNER' FOR UPDATE`;
    if (!target.length) throw notFound();
    const person = await tx.staffAccount.findUniqueOrThrow({ where: { id }, select: rosterFields });
    if (!person.isActive || person.role !== input.expectedRole)
      throw new DirectoryError(
        409,
        'STAFF_STATE_CHANGED',
        'Personel kaydı değişti. Listeyi yenileyip tekrar kontrol edin.',
      );
    if (input.action === 'role' && input.role === person.role)
      throw new DirectoryError(409, 'STAFF_ROLE_UNCHANGED', 'Personel zaten bu görevde.');
    if (input.action !== 'revoke')
      await tx.staffAccount.update({
        where: { id },
        data: input.action === 'disable' ? { isActive: false } : { role: input.role },
      });
    const removed = await tx.staffSession.deleteMany({ where: { staffId: id } });
    await auditChange(tx, actor, id, input.action, {
      fromRole: person.role,
      ...(input.action === 'role' ? { toRole: input.role } : {}),
      disabled: input.action === 'disable',
      removedSessions: removed.count,
    });
    return { ok: true };
  });
}
