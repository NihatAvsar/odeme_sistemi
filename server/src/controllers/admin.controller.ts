import { billIntegrity } from './bill-integrity.controller.js';
import { registerTenderBody } from '../schemas/payment.js';
import { paymentReviewRouter } from './payment-review.controller.js';
import { staffDirectoryRouter } from './staff-directory.controller.js';
import { z } from 'zod';
import { createOpaqueToken } from '../auth/tokens.js';
import { kitchenRouter } from './kitchen.controller.js';
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { realtimeGateway } from '../lib/realtime.js';
import { requireAdminAuth, allowRoles, staffOf } from '../middleware/admin-auth.js';
import { adminMenuRouter } from './admin-menu.controller.js';
import { groupOrderItems } from '../lib/order-presenter.js';
import { paymentService } from '../services/payment.service.js';
import { releaseDueTables } from '../services/table-release.service.js';
import { overviewRouter } from './overview.controller.js';
import { reportsRouter } from './reports.controller.js';
import { adminTableActionsRouter } from './table-actions.controller.js';
import { getAuditRequestContext, writeAuditLog } from '../lib/audit.js';
import { validate } from '../middleware/validate.js';
import { params, promotionCreateBody, promotionUpdateBody, settingsUpdateBody, tableStatusUpdateBody } from '../schemas/api.js';
import { getEffectiveTableStatus } from '../lib/table-status.js';

export const adminRouter = Router();

adminRouter.use(requireAdminAuth);
adminRouter.use('/staff', staffDirectoryRouter);
adminRouter.get('/tables/:tableId/bills/:orderId/integrity', allowRoles('OWNER','CASHIER'), billIntegrity);

adminRouter.use('/overview',overviewRouter);
adminRouter.use('/payment-review', allowRoles('OWNER','CASHIER'), paymentReviewRouter);
adminRouter.use('/kitchen', allowRoles('OWNER','KITCHEN'), kitchenRouter);
adminRouter.use('/menu', allowRoles('OWNER'), adminMenuRouter);
adminRouter.use('/reports', allowRoles('OWNER','CASHIER'), reportsRouter);
adminRouter.use('/table-actions', allowRoles('OWNER','CASHIER','WAITER'), adminTableActionsRouter);

const newTables = z.object({
  restaurantId: z.string().max(128).optional(), count: z.number().int().min(1).max(50).optional(),
  namePrefix: z.string().trim().min(1).max(70).optional(), capacity: z.number().int().min(1).max(100).optional(),
  startCode: z.number().int().min(1).max(999999).optional(),
}).strict();
adminRouter.post('/tables', allowRoles('OWNER'), validate({ body: newTables }), async (req, res, next) => {
  try {
    const { restaurantId, count = 1, namePrefix = 'Masa', capacity = 4, startCode } = req.body as {
      restaurantId?: string;
      count?: number;
      namePrefix?: string;
      capacity?: number;
      startCode?: number;
    };

    const resolvedRestaurantId = staffOf(req).restaurantId;
    if (restaurantId && restaurantId !== resolvedRestaurantId) {
      res.status(403).json({ message: 'Restoran uyuşmuyor.' });
      return;
    }

    const tables = await prisma.$transaction(async tx => {
      // Two restaurant managers may print a batch simultaneously. Never commit a partial QR batch.
      await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${resolvedRestaurantId} FOR UPDATE`;
      const existing = await tx.table.findMany({where:{restaurantId:resolvedRestaurantId},select:{code:true}});
      const used = new Set(existing.map(t=>t.code));
      let candidate = startCode ?? (existing.reduce((max,t)=>/^\d{1,6}$/.test(t.code)?Math.max(max,Number(t.code)):max,0)+1);
      const result:Array<{id:string;code:string;name:string|null;qrToken:string}>=[];
      while(result.length < count){
        while(used.has(String(candidate)))candidate++;
        if(candidate>999999) { throw new RangeError('TABLE_CODE_RANGE'); }
        const code=String(candidate++);used.add(code);
        result.push(await tx.table.create({data:{restaurantId:resolvedRestaurantId,code,name:namePrefix+' '+code,qrToken:createOpaqueToken(),status:'AVAILABLE',capacity},select:{id:true,code:true,name:true,qrToken:true}}));
      }
      return result;
    });

    await writeAuditLog({
      restaurantId: resolvedRestaurantId,
      action: 'table.create',
      entityType: 'Table',
      payload: { count:tables.length },
      ...getAuditRequestContext(req),
    });

    realtimeGateway.emitToRestaurant(resolvedRestaurantId, 'tables.created', { restaurantId: resolvedRestaurantId, count: tables.length });
    res.status(201).json({ tables });
  } catch (error) {
    if(error instanceof RangeError && error.message==='TABLE_CODE_RANGE'){res.status(400).json({message:'Masa kodu aralığı dolu; daha düşük bir başlangıç kodu seçin.'});return;}
    if ((error as { code?: string }).code === 'P2002') {
      res.status(409).json({ message: 'Bu masa kodu zaten kullaniliyor. Lutfen farkli bir baslangic kodu deneyin.' });
      return;
    }
    next(error);
  }
});

adminRouter.post('/tables/:tableId/cash-settle', allowRoles('OWNER','CASHIER'), validate({ params: params.tableId, body: registerTenderBody }), async (req, res, next) => {
  try {
    const staff = staffOf(req);
    const result = await paymentService.cashSettleTable({
      ...registerTenderBody.parse(req.body), tableId:String(req.params.tableId), restaurantId:staff.restaurantId, actorId:staff.id,
    }, getAuditRequestContext(req));
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/tables/:tableId/status', allowRoles('OWNER','CASHIER','WAITER'), validate({ params: params.tableId, body: tableStatusUpdateBody }), async (req, res, next) => {
  try {
    const tableId = String(req.params.tableId);
    const { status } = req.body as { status: 'AVAILABLE' | 'RESERVED' };
    const restaurantId=staffOf(req).restaurantId;
    const change=await prisma.$transaction(async tx=>{
      // Same lock ordering as QR scanning, order approval and settlement. No unlocked read-then-overwrite.
      await tx.$queryRaw`SELECT id FROM tables WHERE id=${tableId} AND restaurantId=${restaurantId} FOR UPDATE`;
      const table=await tx.table.findUnique({where:{id:tableId,restaurantId},include:{sessions:{
        where:{status:'OPEN'},select:{
          orders:{where:{status:{in:['OPEN','PARTIALLY_PAID','PENDING_PAYMENT']}},select:{status:true,remaining:true},take:1},
          requests:{where:{status:'PENDING_APPROVAL'},select:{status:true},take:1},
          guestSessions:{where:{expiresAt:{gt:new Date()}},select:{id:true},take:1},
        },
      }}});
      if(!table)return {http:404,message:'Masa bulunamadı.'}as const;
      const current=getEffectiveTableStatus(table);
      const hasBillOrRequest=table.sessions.some(visit=>visit.orders.length>0||visit.requests.length>0);
      const hasGuests=table.sessions.some(visit=>visit.guestSessions.length>0);
      if(hasBillOrRequest||!['AVAILABLE','RESERVED'].includes(current)||(status==='RESERVED'&&hasGuests)){
        return {http:409,message:'Aktif ziyaret, sipariş ya da temizlik bitmeden masa durumu değiştirilemez.'}as const;
      }
      const updated=await tx.table.update({where:{id:tableId,restaurantId},data:{status,releaseAt:null}});
      return {http:200,before:table.status,updated}as const;
    },{isolationLevel:'ReadCommitted'});
    if(change.http!==200){res.status(change.http).json({message:change.message});return;}
    await writeAuditLog({restaurantId,action:'table.status_update',entityType:'Table',entityId:tableId,
      payload:{before:change.before,after:status},...getAuditRequestContext(req)});
    realtimeGateway.emitToRestaurant(restaurantId, 'table.updated', { tableId, status: change.updated.status });
    res.json(change.updated);
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/tables', allowRoles('OWNER','CASHIER','WAITER'), async (req, res, next) => {
  try {
    await releaseDueTables(new Date(), staffOf(req).restaurantId);

    const tables = await prisma.table.findMany({
      where: { restaurantId: staffOf(req).restaurantId },
      include: {
        sessions: {
          where: { status: 'OPEN' },
          take: 1,
          orderBy: { openedAt: 'desc' },
          include: {
            orders: {
              where: { status: { in: ['OPEN', 'PARTIALLY_PAID', 'PENDING_PAYMENT'] } },
              take: 1,
              include: { items: true },
            },
            requests: {
              where: { status: 'PENDING_APPROVAL' },
              take: 1,
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
      orderBy: { code: 'asc' },
    });

    res.json(tables.map((table) => ({ ...table, status: getEffectiveTableStatus(table) })));
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/tables/:tableId', allowRoles('OWNER','CASHIER','WAITER'), async (req, res, next) => {
  try {
    await releaseDueTables(new Date(), staffOf(req).restaurantId);

    const table = await prisma.table.findUnique({
      where: { id: String(req.params.tableId), restaurantId: staffOf(req).restaurantId },
      include: {
        sessions: {
          where: { status: 'OPEN' },
          take: 1,
          orderBy: { openedAt: 'desc' },
          include: {
            orders: {
              where: { status: { in: ['OPEN', 'PARTIALLY_PAID', 'PENDING_PAYMENT'] } },
              take: 1,
              include: { items: true },
            },
            requests: {
              orderBy: { createdAt: 'desc' },
              take: 20,
            },
          },
        },
      },
    });

    if (!table) {
      res.status(404).json({ message: 'Table not found' });
      return;
    }

    const activeOrder = table.sessions[0]?.orders[0];
    res.json({
      ...table,
      status: getEffectiveTableStatus(table),
      sessions: table.sessions.map((session) => ({
        ...session,
        orders: session.orders.map((order) => ({
          ...order,
          items: groupOrderItems(order.items),
        })),
      })),
      activeOrder: activeOrder
        ? {
            ...activeOrder,
            items: groupOrderItems(activeOrder.items),
          }
        : null,
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/pending-orders', allowRoles('OWNER','CASHIER','WAITER'), async (req, res, next) => {
  try {
    const pending = await prisma.orderRequest.findMany({
      where: { restaurantId: staffOf(req).restaurantId, status: 'PENDING_APPROVAL' },
      orderBy: { createdAt: 'desc' },
      include: {
        tableSession: { include: { table: true } },
      },
    });

    res.json(pending);
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/settings', allowRoles('OWNER'), async (req, res, next) => {
  try {
    const restaurant = { id: staffOf(req).restaurantId };

    const settings = await prisma.restaurantSettings.upsert({
      where: { restaurantId: restaurant.id },
      create: { restaurantId: restaurant.id, serviceFeeValue: 0, isServiceFeeEnabled: false },
      update: {},
    });

    res.json({ ...settings, serviceFeeValue: 0, isServiceFeeEnabled: false });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/settings', allowRoles('OWNER'), validate({ body: settingsUpdateBody }), async (req, res, next) => {
  try {
    const restaurant = { id: staffOf(req).restaurantId };

    const settings = await prisma.restaurantSettings.upsert({
      where: { restaurantId: restaurant.id },
      create: { restaurantId: restaurant.id, isServiceFeeEnabled: false, serviceFeeValue: 0 },
      update: { isServiceFeeEnabled: false, serviceFeeValue: 0 },
    });

    await writeAuditLog({
      restaurantId: restaurant.id,
      action: 'settings.update',
      entityType: 'RestaurantSettings',
      entityId: settings.id,
      payload: { after: settings },
      ...getAuditRequestContext(req),
    });

    res.json({ ...settings, serviceFeeValue: 0, isServiceFeeEnabled: false });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/promotions', allowRoles('OWNER'), async (req, res, next) => {
  try {
    const promotions = await prisma.promotion.findMany({ where:{ restaurantId: staffOf(req).restaurantId }, orderBy: { createdAt: 'desc' } });
    res.json(promotions);
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/promotions', allowRoles('OWNER'), validate({ body: promotionCreateBody }), async (req, res, next) => {
  try {
    const { name, code, discountType = 'PERCENT', discountValue, minOrderAmount = 0, startsAt, endsAt, usageLimit, isActive = true } = req.body as {
      name?: string;
      code?: string;
      discountType?: 'PERCENT' | 'FIXED';
      discountValue?: number;
      minOrderAmount?: number;
      startsAt?: string;
      endsAt?: string;
      usageLimit?: number;
      isActive?: boolean;
    };
    const restaurant = {id: staffOf(req).restaurantId};
    if (!restaurant || !name || discountValue === undefined) {
      res.status(400).json({ message: 'Invalid promotion payload' });
      return;
    }

    const promotion = await prisma.promotion.create({
      data: {
        restaurantId: restaurant.id,
        name,
        code: code?.trim().toUpperCase() || null,
        discountType,
        discountValue,
        minOrderAmount,
        startsAt: startsAt ? new Date(startsAt) : null,
        endsAt: endsAt ? new Date(endsAt) : null,
        usageLimit,
        isActive,
      },
    });

    await writeAuditLog({
      restaurantId: restaurant.id,
      action: 'promotion.create',
      entityType: 'Promotion',
      entityId: promotion.id,
      payload: { new: promotion },
      ...getAuditRequestContext(req),
    });

    res.status(201).json(promotion);
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/promotions/:promotionId', allowRoles('OWNER'), validate({ params: params.promotionId, body: promotionUpdateBody }), async (req, res, next) => {
  try {
    const promotionId = String(req.params.promotionId);
    const existing = await prisma.promotion.findUnique({ where: { id: promotionId, restaurantId: staffOf(req).restaurantId } });
    if (!existing) { res.status(404).json({ message: 'Kampanya bulunamadı.' }); return; }
    const promotion = await prisma.promotion.update({
      where: { id: promotionId, restaurantId: staffOf(req).restaurantId },
      data: req.body,
    });

    await writeAuditLog({
      restaurantId: promotion.restaurantId,
      action: 'promotion.update',
      entityType: 'Promotion',
      entityId: promotion.id,
      payload: { before: existing, after: promotion },
      ...getAuditRequestContext(req),
    });
    res.json(promotion);
  } catch (error) {
    next(error);
  }
});
