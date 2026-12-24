import { releaseDueTableInTransaction, publishTableReleased } from '../services/table-release.service.js';
import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { groupOrderItems } from '../lib/order-presenter.js';
import { prepareGuestVisit } from '../auth/guest-session.js';
import { cookieOptions, GUEST_COOKIE, isOpaqueToken } from '../auth/tokens.js';
import { requireBrowserMarker } from '../middleware/browser-request.js';

export const tablesRouter = Router();
const sessionInclude = {
  requests: { take: 10, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, createdAt: true } },
  orders: {
    where: { status: { in: ['OPEN', 'PARTIALLY_PAID', 'PENDING_PAYMENT'] } },
    take: 1,
    orderBy: { createdAt: 'desc' },
    include: { items: true },
  },
} satisfies Prisma.TableSessionInclude;
tablesRouter.get('/:tableCode', requireBrowserMarker, async (req, res) => {
  const qrToken = req.params.tableCode;
  if (!isOpaqueToken(qrToken)) {
    res.status(404).json({ message: 'Masa bulunamadı. Lütfen masadaki QR kodunu okutun.' });
    return;
  }
  const result = await prisma.$transaction(async (tx) => {
    // The same physical table can be scanned from two phones at once. Serialize visit creation.
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM tables WHERE qrToken = ${qrToken} FOR UPDATE`;
    const table = rows[0]
      ? await tx.table.findUnique({
          where: { id: rows[0].id },
          select: {
            id: true,
            restaurantId: true,
            qrToken: true,
            name: true,
            code: true,
            status: true,
            releaseAt: true,
          },
        })
      : null;
    if (!table || table.qrToken !== qrToken) return { status: 404, message: 'Masa bulunamadı.' } as const;
    let released = false;
    if (table.status === 'CLEANING' && table.releaseAt && table.releaseAt <= new Date()) {
      released = await releaseDueTableInTransaction(tx, table.id, new Date(), table.restaurantId);
      if (released) table.status = 'AVAILABLE';
    }
    if (['RESERVED', 'CLEANING', 'DISABLED'].includes(table.status))
      return { status: 423, message: 'Bu masa şu anda açık değil.' } as const;
    const session =
      (await tx.tableSession.findFirst({
        where: { tableId: table.id, restaurantId: table.restaurantId, status: 'OPEN' },
        orderBy: { openedAt: 'desc' },
        include: sessionInclude,
      })) ??
      (await tx.tableSession.create({
        data: { tableId: table.id, restaurantId: table.restaurantId, status: 'OPEN' },
        include: sessionInclude,
      }));
    const { qrToken: _token, releaseAt: _until, ...publicTable } = table;
    const grant = await prepareGuestVisit(tx, req.headers.cookie, session.id);
    return { status: 200, table: publicTable, session, grant, released } as const;
  },{isolationLevel:'ReadCommitted'});
  if (result.status !== 200) {
    res.status(result.status).json({ message: result.message });
    return;
  }
  if (result.released) publishTableReleased(result.table.restaurantId, result.table.id);
  if (result.grant)
    res.cookie(GUEST_COOKIE, result.grant.token, {
      ...cookieOptions('guest'),
      expires: result.grant.expiresAt,
    });
  const order = result.session.orders[0];
  res.json({
    table: result.table,
    session: { id: result.session.id, status: result.session.status, orderRequests: result.session.requests },
    activeOrder: order
      ? {
          ...order,
          discount: Number(order.discount),
          serviceFee: Number(order.serviceFee),
          total: Number(order.total),
          remaining: Number(order.remaining),
          items: groupOrderItems(order.items),
        }
      : null,
  });
});
