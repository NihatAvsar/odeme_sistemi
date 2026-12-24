import { guestVisit } from '../middleware/guest-auth.js';
import { isOpaqueToken } from '../auth/tokens.js';
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAdminAuth,allowRoles,staffOf } from '../middleware/admin-auth.js';
import { realtimeGateway } from '../lib/realtime.js';
import { getAuditRequestContext, writeAuditLog } from '../lib/audit.js';
import { incrementMetric } from '../lib/metrics.js';
import { validate } from '../middleware/validate.js';
import { orderRequestApproveBody, orderRequestCreateBody, orderRequestRejectBody, params } from '../schemas/api.js';

import { publishVisitCleanup } from '../services/visit-completion.js';
import { approveRequest, createRequest, rejectRequest } from '../services/order-approval.service.js';
import { OrderWorkflowError, type RequestedLine } from '../services/order-pricing.js';

export const orderRequestsRouter = Router();

orderRequestsRouter.post('/', validate({ body: orderRequestCreateBody }), async (req, res, next) => {
  try {
    const { tableId, requestKey, requestedBy, note, couponCode, items } = req.body as {
      tableId?: string;
      requestKey?: string;
      requestedBy?: string;
      note?: string;
      couponCode?: string;
      items?: RequestedLine[];
    };

    if (!tableId || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ message: 'Invalid order request payload' });
      return;
    }

    const visit=await guestVisit(req,res); if(!visit)return;
    if(!isOpaqueToken(tableId)||visit.tableSession.status!=='OPEN'){res.status(404).json({message:'Masa bulunamadı.'});return;}
    const table = await prisma.table.findFirst({
      where: {
        id:visit.tableSession.tableId, qrToken:tableId,
      },
      include: {
        restaurant: true,
        sessions: {
          where: { id:visit.tableSessionId, status: 'OPEN' },
          take: 1,
          orderBy: { openedAt: 'desc' },
        },
      },
    });

    if (!table || table.qrToken !== tableId || table.sessions.length === 0) {
      res.status(404).json({ message: 'Open table session not found' });
      return;
    }

    const { request: orderRequest, created } = await createRequest({
      restaurantId: table.restaurantId, sessionId: table.sessions[0].id,
      requestKey, requestedBy, note, couponCode, lines: items,
      recoveryGuestId: req.body.recoverable === true ? visit.id : undefined,
    });

    if (!created) { res.json(orderRequest); return; }
    await writeAuditLog({
      restaurantId: table.restaurantId,
      action: 'order_request.create',
      entityType: 'OrderRequest',
      entityId: orderRequest.id,
      payload: { count:items.length, status:'PENDING_APPROVAL' },
      ...getAuditRequestContext(req),
    });

    realtimeGateway.emitToTable(table.id, 'table.updated', {
      tableId: table.id,
      status: 'PENDING_APPROVAL',
    });
    realtimeGateway.emitToTable(table.id, 'order-request.created', {
      tableId: table.id,
      orderRequestId: orderRequest.id,
    });
    // Admin paneli de dinleyebilsin
    realtimeGateway.emitToRestaurant(table.restaurantId, 'order-request.created', {
      tableId: table.id,
      orderRequestId: orderRequest.id,
    });

    res.status(201).json(orderRequest);
  } catch (error) {
    if (error instanceof OrderWorkflowError) { res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    next(error);
  }
});

orderRequestsRouter.use(requireAdminAuth,allowRoles('OWNER','CASHIER','WAITER'));

orderRequestsRouter.get('/', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : 'PENDING_APPROVAL';

    const requests = await prisma.orderRequest.findMany({
      where: { restaurantId:staffOf(req).restaurantId, status: status as any },
      orderBy: { createdAt: 'desc' },
      include: {
        tableSession: {
          include: { table: true },
        },
      },
    });

    res.json(requests);
  } catch (error) {
    if (error instanceof OrderWorkflowError) { res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    next(error);
  }
});

orderRequestsRouter.post('/:id/approve', validate({ params: params.orderRequestId, body: orderRequestApproveBody }), async (req, res, next) => {
  try {
    const requestId = String(req.params.id);
    const adminName = staffOf(req).id;
    const request = await prisma.orderRequest.findUnique({
      where: { id: requestId,restaurantId:staffOf(req).restaurantId },
      include: {
        tableSession: { include: { table: true } },
      },
    }) as any;

    if (!request) {
      res.status(404).json({ message: 'Order request not found' });
      return;
    }

    if (request.status !== 'PENDING_APPROVAL') {
      res.status(409).json({ message: 'Bu istek daha önce işlendi.' });
      return;
    }

    const approvedOrder = await approveRequest(request, adminName);

    realtimeGateway.emitToTable(request.tableSession.table.id, 'order.updated', {
      orderId: approvedOrder.id,
      tableId: request.tableSession.table.id,
    });
    realtimeGateway.emitToTable(request.tableSession.table.id, 'order-request.updated', {
      tableId: request.tableSession.table.id,
      orderRequestId: request.id,
      status: 'APPROVED',
    });
    realtimeGateway.emitToRestaurant(request.restaurantId, 'order-request.updated', {
      tableId: request.tableSession.table.id,
      orderRequestId: request.id,
      status: 'APPROVED',
    });
    realtimeGateway.emitToRestaurant(request.restaurantId, 'kitchen.ticket.created', {
      restaurantId: request.restaurantId,
      orderId: approvedOrder.id,
    });
    incrementMetric('order_request_events_total', { action: 'approve' });

    await writeAuditLog({
      restaurantId: request.restaurantId,
      actorId: adminName,
      action: 'order_request.approve',
      entityType: 'OrderRequest',
      entityId: request.id,
      payload: { status:'APPROVED' },
      ...getAuditRequestContext(req),
    });

    res.json(approvedOrder);
  } catch (error) {
    if (error instanceof OrderWorkflowError) { res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    next(error);
  }
});

orderRequestsRouter.post('/:id/reject', validate({ params: params.orderRequestId, body: orderRequestRejectBody }), async (req, res, next) => {
  try {
    const requestId = String(req.params.id);
    const adminName = staffOf(req).id;
    const { reason } = req.body as {reason?:string};
    const request = await prisma.orderRequest.findUnique({
      where: { id: requestId,restaurantId:staffOf(req).restaurantId },
      include: { tableSession: { include: { table: true } } },
    }) as any;

    if (!request) {
      res.status(404).json({ message: 'Order request not found' });
      return;
    }

    const updated = await rejectRequest(request, adminName, reason);
    if (updated.cleaning) publishVisitCleanup(request.restaurantId,updated.tableId);

    realtimeGateway.emitToTable(request.tableSession.table.id, 'order-request.updated', {
      tableId: request.tableSession.table.id,
      orderRequestId: request.id,
      status: 'REJECTED',
    });
    realtimeGateway.emitToRestaurant(request.restaurantId, 'order-request.updated', {
      tableId: request.tableSession.table.id,
      orderRequestId: request.id,
      status: 'REJECTED',
    });
    incrementMetric('order_request_events_total', { action: 'reject' });

    await writeAuditLog({
      restaurantId: request.restaurantId,
      actorId: adminName,
      action: 'order_request.reject',
      entityType: 'OrderRequest',
      entityId: request.id,
      payload: { status:'REJECTED' },
      ...getAuditRequestContext(req),
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof OrderWorkflowError) { res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    next(error);
  }
});
