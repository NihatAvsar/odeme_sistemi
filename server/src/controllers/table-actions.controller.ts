import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { realtimeGateway } from '../lib/realtime.js';
import { staffOf } from '../middleware/admin-auth.js';
import { guestVisit } from '../middleware/guest-auth.js';
import { isOpaqueToken } from '../auth/tokens.js';
import { getAuditRequestContext, writeAuditLog } from '../lib/audit.js';
import { validate } from '../middleware/validate.js';
import { advanceTableAction } from '../services/table-action-transition.js';
import { params, tableActionCreateBody, tableActionUpdateBody } from '../schemas/api.js';

const actionTypes = ['CALL_WAITER', 'REQUEST_BILL', 'SEND_NOTE'] as const;
const actionStatuses = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CANCELLED'] as const;

type TableActionType = (typeof actionTypes)[number];
type TableActionStatus = (typeof actionStatuses)[number];

function isTableActionType(value: unknown): value is TableActionType {
  return typeof value === 'string' && actionTypes.includes(value as TableActionType);
}

function isTableActionStatus(value: unknown): value is TableActionStatus {
  return typeof value === 'string' && actionStatuses.includes(value as TableActionStatus);
}

export const tableActionsRouter = Router();
export const adminTableActionsRouter = Router();

tableActionsRouter.post('/:tableCode/actions', validate({ params: params.tableCode, body: tableActionCreateBody }), async (req, res, next) => {
  try {
    const tableCode = String(req.params.tableCode);
    const { type, message } = req.body as { type?: unknown; message?: unknown };
    if (!isTableActionType(type)) {
      res.status(400).json({ message: 'Invalid table action type' });
      return;
    }

    const cleanMessage = typeof message === 'string' ? message.trim() : undefined;
    if (type === 'SEND_NOTE' && !cleanMessage) {
      res.status(400).json({ message: 'Not göndermek için mesaj gerekli' });
      return;
    }

    const visit = await guestVisit(req, res);
    if (!visit) return;
    if (!isOpaqueToken(tableCode) || visit.tableSession.status !== 'OPEN') {
      res.status(404).json({ message: 'Masa bulunamadı.' });
      return;
    }
    const { restaurantId, tableId } = visit.tableSession;
    const result = await prisma.$transaction(async (tx) => {
      // Use the same physical table -> visit lock order as QR scans and settlement.
      // Concurrent submissions serialize, and a visit that closes while waiting cannot create an action.
      const tables = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM tables WHERE id = ${tableId} AND restaurantId = ${restaurantId} AND qrToken = ${tableCode} FOR UPDATE`;
      if (!tables.length) return { kind: 'missing' } as const;
      await tx.$queryRaw`SELECT id FROM table_sessions WHERE id = ${visit.tableSessionId} AND tableId = ${tableId} AND restaurantId = ${restaurantId} FOR UPDATE`;
      const session = await tx.tableSession.findFirst({
        where: { id: visit.tableSessionId, restaurantId, tableId, status: 'OPEN',
          table: { status: { in: ['AVAILABLE', 'OCCUPIED'] } } },
        select: { id: true },
      });
      if (!session) return { kind: 'closed' } as const;
      const existingOpen = await tx.tableAction.findFirst({
        where: { restaurantId, tableId, sessionId: session.id, type, status: 'OPEN' },
        select: { id: true },
      });
      if (existingOpen) {
        // Never return a prior customer's (or another phone's) note to a guest.
        return { kind: 'duplicate' } as const;
      }
      const action = await tx.tableAction.create({
        data: { restaurantId, tableId, sessionId: session.id, type, message: cleanMessage },
      });
      return { kind: 'created', action } as const;
    }, { isolationLevel: 'ReadCommitted' });

    if (result.kind === 'missing') {
      res.status(404).json({ message: 'Masa bulunamadı.' });
      return;
    }
    if (result.kind === 'closed') {
      res.status(409).json({ message: 'Masa oturumu kapanmış veya isteğe kapalı.' });
      return;
    }
    if (result.kind === 'duplicate') {
      res.status(409).json({
        code: 'TABLE_ACTION_ALREADY_OPEN',
        message: type === 'SEND_NOTE'
          ? 'Bu masada açık bir not var. Yeni notunuz iletilmedi; lütfen mevcut isteğin tamamlanmasını bekleyin.'
          : 'Bu istek zaten iletildi',
      });
      return;
    }
    const { action } = result;

    await writeAuditLog({
      restaurantId,
      action: 'table_action.create',
      entityType: 'TableAction',
      entityId: action.id,
      payload: { type, status:'OPEN' },
      ...getAuditRequestContext(req),
    });

    realtimeGateway.emitToRestaurant(restaurantId, 'table.action.created', {
      restaurantId,
      tableId,
      actionId: action.id,
      type,
    });

    realtimeGateway.emitToTable(tableId, 'table.action.created', {
      restaurantId,
      tableId,
      actionId: action.id,
      type,
    });

    res.status(201).json(action);
  } catch (error) {
    next(error);
  }
});

adminTableActionsRouter.get('/', async (req, res, next) => {

  try {
    const status = req.query.status;
    const where = isTableActionStatus(status) ? { status } : {};
    const actions = await prisma.tableAction.findMany({
      where:{...where,restaurantId:staffOf(req).restaurantId},
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        table: true,
        session: true,
      },
    });

    res.json(actions);
  } catch (error) {
    next(error);
  }
});

adminTableActionsRouter.patch('/:actionId', validate({ params: params.actionId, body: tableActionUpdateBody }), async (req, res, next) => {

  try {
    const actionId = String(req.params.actionId);
    const { status, resolvedBy } = req.body as { status?: unknown; resolvedBy?: unknown };
    if (!isTableActionStatus(status)) {
      res.status(400).json({ message: 'Invalid table action status' });
      return;
    }

    const staff = staffOf(req);
    const result = await advanceTableAction(prisma, {
      id: actionId, restaurantId: staff.restaurantId, actorId: staff.id, status,
    });
    if (result.kind === 'missing') {
      res.status(404).json({ message: 'Table action not found' });
      return;
    }
    if (result.kind === 'conflict') {
      res.status(409).json({
        code: 'TABLE_ACTION_CHANGED',
        message: 'Masa isteğinin durumu değişmiş veya artık kapalı. Güncel listeyi kontrol edin.',
      });
      return;
    }
    if (result.kind === 'unchanged') {
      res.json(result.action);
      return;
    }
    const action = result.action;

    await writeAuditLog({
      restaurantId: action.restaurantId,
      actorId: staffOf(req).id,
      action: 'table_action.update',
      entityType: 'TableAction',
      entityId: action.id,
      payload: { before: { status: result.before }, after: { status: action.status, resolvedAt: action.resolvedAt } },
      ...getAuditRequestContext(req),
    });

    // Marking a request as handled never records money. Cashier explicitly captures a tender separately.
    realtimeGateway.emitToRestaurant(action.restaurantId, 'table.action.updated', {
      restaurantId: action.restaurantId,
      tableId: action.tableId,
      actionId: action.id,
      status,
    });

    realtimeGateway.emitToTable(action.tableId, 'table.action.updated', {
      restaurantId: action.restaurantId,
      tableId: action.tableId,
      actionId: action.id,
      status,
    });

    res.json(action);
  } catch (error) {
    next(error);
  }
});
