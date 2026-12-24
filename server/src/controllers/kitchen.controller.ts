import { Router } from 'express';
import type { KitchenStatus } from '@prisma/client';
import { updateKitchenTicket } from '../services/order-approval.service.js';
import { publishVisitCleanup } from '../services/visit-completion.js';
import { OrderWorkflowError } from '../services/order-pricing.js';
import { kitchenTicketSelect, kitchenTicketDto } from '../lib/kitchen-ticket.js';
import { prisma } from '../lib/prisma.js';
import { staffOf } from '../middleware/admin-auth.js';
import { realtimeGateway } from '../lib/realtime.js';
import { getAuditRequestContext, writeAuditLog } from '../lib/audit.js';
import { validate } from '../middleware/validate.js';
import { kitchenTicketUpdateBody, params } from '../schemas/api.js';

export const kitchenRouter = Router();
kitchenRouter.get('/tickets', async (req, res, next) => {
  try {
    const tickets = await prisma.orderItem.findMany({
      where: {
        order: { restaurantId: staffOf(req).restaurantId },
        kitchenStatus: { notIn: ['SERVED', 'CANCELLED'] },
      },
      select: kitchenTicketSelect,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    res.json(tickets.map(kitchenTicketDto));
  } catch (e) {
    next(e);
  }
});
kitchenRouter.patch(
  '/tickets/:orderItemId',
  validate({ params: params.orderItemId, body: kitchenTicketUpdateBody }),
  async (req, res, next) => {
    try {
      const orderItemId = String(req.params.orderItemId),
        staff = staffOf(req);
      const { status, expectedStatus } = req.body as { status: KitchenStatus; expectedStatus: KitchenStatus };
      const link = await prisma.orderItem.findFirst({
        where: { id: orderItemId, order: { restaurantId: staff.restaurantId } },
        select: { order: { select: { sessionId: true } } },
      });
      if (!link) {
        res.status(404).json({ message: 'Mutfak fişi bulunamadı.' });
        return;
      }
      const { item, changed, before, cleaning, tableId } = await updateKitchenTicket({
        orderItemId,
        restaurantId: staff.restaurantId,
        sessionId: link.order.sessionId,
        status,
        expectedStatus,
      });
      if (changed) {
        if (cleaning) publishVisitCleanup(staff.restaurantId, tableId);
        realtimeGateway.emitToTable(tableId, 'kitchen.ticket.updated', { tableId });
        realtimeGateway.emitToRestaurant(staff.restaurantId, 'kitchen.ticket.updated', {
          restaurantId: staff.restaurantId,
          orderItemId,
          status,
        });
        await writeAuditLog({
          restaurantId: staff.restaurantId,
          actorId: staff.id,
          action: 'kitchen.ticket.update',
          entityType: 'OrderItem',
          entityId: item.id,
          payload: { before: { kitchenStatus: before }, after: { kitchenStatus: status } },
          ...getAuditRequestContext(req),
        });
      }
      res.json(kitchenTicketDto(item));
    } catch (e) {
      if (e instanceof OrderWorkflowError) {
        res.status(e.status).json({ message: e.message });
        return;
      }
      next(e);
    }
  },
);
