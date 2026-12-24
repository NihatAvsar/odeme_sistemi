import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { createOpaqueToken, GUEST_COOKIE, GUEST_TTL_MS, readCookieToken, tokenHash } from './tokens.js';
export async function resolveGuest(header?: string, client: Prisma.TransactionClient = prisma) {
  const token = readCookieToken(header, GUEST_COOKIE);
  if (!token) return null;
  return client.tableGuestSession.findFirst({
    where: { tokenHash: tokenHash(token), expiresAt: { gt: new Date() } },
    select: {
      id: true,
      expiresAt: true,
      tableSessionId: true,
      tableSession: { select: { restaurantId: true, tableId: true, status: true } },
    },
  });
}
export async function prepareGuestVisit(
  client: Prisma.TransactionClient,
  cookieHeader: string | undefined,
  tableSessionId: string,
) {
  const existing = await resolveGuest(cookieHeader, client);
  if (existing?.tableSessionId === tableSessionId) return null;
  const token = createOpaqueToken(),
    expiresAt = new Date(Date.now() + GUEST_TTL_MS);
  await client.tableGuestSession.create({ data: { tokenHash: tokenHash(token), tableSessionId, expiresAt } });
  return { token, expiresAt };
}
