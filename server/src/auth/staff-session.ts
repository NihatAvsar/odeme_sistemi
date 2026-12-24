import { prisma } from '../lib/prisma.js';
import { createOpaqueToken, readCookieToken, STAFF_COOKIE, STAFF_TTL_MS, tokenHash } from './tokens.js';
import { hashPassword, verifyPassword } from './password.js';
export const staffRoles = ['OWNER', 'CASHIER', 'WAITER', 'KITCHEN'] as const;
export type StaffRole = (typeof staffRoles)[number];
export type StaffIdentity = {
  id: string;
  username: string;
  displayName: string;
  role: StaffRole;
  restaurantId: string;
  restaurant: { name: string; slug: string };
};
const staffSelect = {
  id: true,
  username: true,
  displayName: true,
  role: true,
  restaurantId: true,
  restaurant: { select: { name: true, slug: true } },
} as const;
export async function issueStaffLogin(
  restaurantSlug: string,
  username: string,
  password: string,
  oldCookie?: string,
) {
  const account = await prisma.staffAccount.findFirst({
    where: { restaurant: { slug: restaurantSlug }, username },
    select: { ...staffSelect, isActive: true, passwordHash: true },
  });
  const valid = await verifyPassword(password, account?.passwordHash);
  if (!account?.isActive || !valid) return null;
  const staffId = account.id;
  const token = createOpaqueToken(),
    expiresAt = new Date(Date.now() + STAFF_TTL_MS);
  const prev = readCookieToken(oldCookie, STAFF_COOKIE);
  const created = await prisma.$transaction(async (tx) => {
    // Password reset/disable and login serialize on this row. Do not mint a new session for credentials just replaced.
    await tx.$queryRaw`SELECT id FROM staff_accounts WHERE id = ${staffId} FOR UPDATE`;
    const current = await tx.staffAccount.findUnique({
      where: { id: staffId },
      select: { ...staffSelect, isActive: true, passwordHash: true },
    });
    if (!current?.isActive || current.passwordHash !== account.passwordHash) return false;
    if (prev) await tx.staffSession.deleteMany({ where: { tokenHash: tokenHash(prev) } });
    await tx.staffSession.create({ data: { tokenHash: tokenHash(token), staffId, expiresAt } });
    const { passwordHash: _hash, isActive: _active, ...staff } = current;
    return staff;
  });
  return created ? { token, expiresAt, staff: created } : null;
}
export async function resolveStaff(header?: string) {
  const token = readCookieToken(header, STAFF_COOKIE);
  if (!token) return null;
  return prisma.staffSession.findFirst({
    where: { tokenHash: tokenHash(token), expiresAt: { gt: new Date() }, staff: { isActive: true } },
    select: { id: true, expiresAt: true, staff: { select: staffSelect } },
  });
}
export async function revokeStaff(header?: string) {
  const token = readCookieToken(header, STAFF_COOKIE);
  if (token) await prisma.staffSession.deleteMany({ where: { tokenHash: tokenHash(token) } });
}

// Password change on a shared restaurant device invalidates all devices, including this one.
// Bind the mutation to the current grant; a parallel reset, sign-out or rotation cannot
// exchange a previously valid password for a newly minted session.
export async function changeOwnPassword(
  staff: StaffIdentity,
  cookie: string | undefined,
  currentPassword: string,
  nextPassword: string,
) {
  const token = readCookieToken(cookie, STAFF_COOKIE);
  if (!token) return false;
  const account = await prisma.staffAccount.findFirst({
    where: { id: staff.id, restaurantId: staff.restaurantId, isActive: true },
    select: { passwordHash: true },
  });
  if (!(await verifyPassword(currentPassword, account?.passwordHash)) || !account) return false;
  const replacement = await hashPassword(nextPassword);
  return prisma.$transaction(async (tx) => {
    const row = await tx.$queryRaw<Array<{ id: string }>>`SELECT s.id FROM staff_accounts a
      JOIN staff_sessions s ON s.staffId=a.id
      WHERE a.id=${staff.id} AND a.restaurantId=${staff.restaurantId} AND a.isActive=true
      AND BINARY a.passwordHash=${account.passwordHash} AND s.tokenHash=${tokenHash(token)}
      AND s.expiresAt > ${new Date()} FOR UPDATE`;
    if (!row.length) return false;
    await tx.staffAccount.update({ where: { id: staff.id }, data: { passwordHash: replacement } });
    await tx.staffSession.deleteMany({ where: { staffId: staff.id } });
    await tx.auditLog.create({
      data: {
        restaurantId: staff.restaurantId,
        actorId: staff.id,
        action: 'staff.password_change',
        entityType: 'StaffAccount',
        entityId: staff.id,
      },
    });
    return true;
  });
}
