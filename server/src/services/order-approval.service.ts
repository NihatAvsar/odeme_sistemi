import { guestOrderPrefix, guestOrderReference } from './guest-order-reference.js';
import { Prisma, type KitchenStatus } from '@prisma/client';
import { allowedKitchenMoves, kitchenTicketSelect } from '../lib/kitchen-ticket.js';
import { prisma } from '../lib/prisma.js';
import { scheduleVisitCleanupIfFinished } from './visit-completion.js';
import { fromMinor, MAX_MINOR, toMinor } from '../lib/money.js';
import {
  appendBill,
  couponDiscountMinor,
  matchesSavedBasket,
  OrderWorkflowError,
  priceChanged,
  priceRequestedLines,
  type RequestedLine,
} from './order-pricing.js';
type Tx = Prisma.TransactionClient;
const conflict = (msg: string): never => {
  throw new OrderWorkflowError(409, msg);
};
async function lockVisit(tx: Tx, restaurantId: string, sessionId: string, requireOpen = true) {
  // Scans, approvals, kitchen, settlement and cleanup share the physical table -> visit -> bill order.
  const link = await tx.tableSession.findFirst({
    where: { id: sessionId, restaurantId },
    select: { tableId: true },
  });
  if (!link) return conflict('Masa oturumu bulunamadı.');
  await tx.$queryRaw`SELECT id FROM tables WHERE id = ${link.tableId} AND restaurantId = ${restaurantId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM table_sessions WHERE id = ${sessionId} AND tableId = ${link.tableId} AND restaurantId = ${restaurantId} FOR UPDATE`;
  const visit = await tx.tableSession.findFirst({
    where: { id: sessionId, restaurantId, tableId: link.tableId },
    select: { status: true, tableId: true, table: { select: { status: true } } },
  });
  if (
    !visit ||
    (requireOpen && (visit.status !== 'OPEN' || !['AVAILABLE', 'OCCUPIED'].includes(visit.table.status)))
  )
    return conflict('Masa oturumu kapanmış veya siparişe kapalı.');
  return visit;
}
async function basket(
  tx: Tx,
  restaurantId: string,
  lines: RequestedLine[],
  couponCode?: string | null,
  redeem = false,
) {
  // Stock is Boolean in this catalog. Serialize the approval snapshot against stock/price edits, not just other approvals.
  const skuIds = [...new Set(lines.map((line) => line.menuItemId))].sort();
  if (!skuIds.length) return conflict('Sepette ürün yok.');
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM menu_items WHERE restaurantId = ${restaurantId} AND id IN (${Prisma.join(skuIds)}) ORDER BY id FOR UPDATE`,
  );
  const groups = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT id FROM menu_option_groups WHERE restaurantId = ${restaurantId} AND menuItemId IN (${Prisma.join(skuIds)}) ORDER BY id FOR UPDATE`,
  );
  if (groups.length)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM menu_options WHERE groupId IN (${Prisma.join(groups.map((g) => g.id))}) ORDER BY id FOR UPDATE`,
    );
  const menu = await tx.menuItem.findMany({
    where: { restaurantId, id: { in: lines.map((i) => i.menuItemId) } },
    include: {
      optionGroups: {
        where: { restaurantId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: { options: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
      },
    },
  });
  const priced = priceRequestedLines(lines, menu),
    subtotal = priced.reduce((s, l) => s + l.lineMinor, 0);
  if (subtotal > MAX_MINOR) return conflict('Sepet toplamı desteklenen aralığın dışında.');
  let discount = 0,
    promoId: string | undefined;
  const expectedDiscount = lines[0].basketDiscountMinor;
  const code = couponCode?.trim().toUpperCase();
  if (code) {
    if (redeem)
      await tx.$queryRaw`SELECT id FROM promotions WHERE restaurantId = ${restaurantId} AND code = ${code} FOR UPDATE`;
    const promo = await tx.promotion.findUnique({ where: { restaurantId_code: { restaurantId, code } } });
    const now = new Date();
    if (
      !promo ||
      !promo.isActive ||
      (promo.startsAt && promo.startsAt > now) ||
      (promo.endsAt && promo.endsAt < now) ||
      toMinor(promo.minOrderAmount) > subtotal ||
      (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit)
    ) {
      const unavailable = expectedDiscount === undefined ? conflict : priceChanged;
      return unavailable('Kupon bu sipariş için geçerli değil. Ücret değiştirilmeden işlem durduruldu.');
    }
    promoId = promo.id;
    discount = couponDiscountMinor(subtotal, promo.discountType, promo.discountValue);
  }
  if (expectedDiscount !== undefined && expectedDiscount !== discount)
    return priceChanged('Kupon tutarı değişmiş. Güncel fiyatla yeni bir istek gerekli.');
  if (redeem && promoId)
    await tx.promotion.update({ where: { id: promoId }, data: { usedCount: { increment: 1 } } });
  return { priced, subtotal, discount };
}
export function createRequest(input: {
  restaurantId: string;
  sessionId: string;
  lines: RequestedLine[];
  requestKey?: string;
  recoveryGuestId?: string;
  requestedBy?: string;
  note?: string;
  couponCode?: string;
}) {
  return prisma.$transaction(
    async (tx) => {
      await lockVisit(tx, input.restaurantId, input.sessionId);
      const bound = input.requestKey && input.recoveryGuestId ? guestOrderReference(input.requestKey, input.recoveryGuestId) : null;
      const legacyId = input.requestKey ? 'req-' + input.requestKey : undefined;
      const id = bound?.id ?? legacyId;
      if (id && legacyId && input.requestKey) {
        const prefix = bound?.prefix ?? guestOrderPrefix(input.requestKey);
        const previous = await tx.orderRequest.findFirst({
          where: {
            restaurantId: input.restaurantId, tableSessionId: input.sessionId,
            OR: [{id: legacyId}, {id: {startsWith: prefix}}],
          },
        });
        if (previous) {
          // Even if a cookie was rotated between an uncertain send and retry, the same
          // attempt cannot create a second order or disclose the previous order payload.
          if (previous.id !== id) throw new OrderWorkflowError(
            409, 'Bu isteğin cihaz oturumu değişti. Siparişi restoran ekibiyle kontrol edin.', 'ORDER_REQUEST_KEY_CONFLICT'
          );
          if (
            (previous.requestedBy ?? '') !== (input.requestedBy ?? '') ||
            (previous.note ?? '') !== (input.note ?? '') ||
            (previous.couponCode ?? '') !== (input.couponCode?.trim().toUpperCase() ?? '') ||
            !matchesSavedBasket(previous.items, input.lines)
          ) {
            throw new OrderWorkflowError(
              409,
              'Bu istek anahtarı farklı bir sepete ait.',
              'ORDER_REQUEST_KEY_CONFLICT',
            );
          }
          return { request: previous, created: false };
        }
      }
      const { priced, discount } = await basket(tx, input.restaurantId, input.lines, input.couponCode);
      const request = await tx.orderRequest.create({
        data: {
          id,
          restaurantId: input.restaurantId,
          tableSessionId: input.sessionId,
          requestedBy: input.requestedBy,
          note: input.note,
          couponCode: input.couponCode?.trim().toUpperCase() || null,
          items: priced.map((line, i) => ({
            menuItemId: line.menuItemId,
            optionIds: line.optionIds,
            quantity: line.quantity,
            label: line.label,
            unitPriceMinor: line.unitPriceMinor,
            ...(i === 0 ? { basketDiscountMinor: discount } : {}),
          })),
        },
      });
      return { request, created: true };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
export function approveRequest(
  input: { id: string; restaurantId: string; tableSessionId: string },
  actor?: string,
) {
  return prisma.$transaction(
    async (tx) => {
      await lockVisit(tx, input.restaurantId, input.tableSessionId);
      const req = await tx.orderRequest.findFirst({
        where: { id: input.id, restaurantId: input.restaurantId, tableSessionId: input.tableSessionId },
      });
      if (!req || req.status !== 'PENDING_APPROVAL') return conflict('Bu istek daha önce işlendi.');
      const claimed = await tx.orderRequest.updateMany({
        where: { id: req.id, status: 'PENDING_APPROVAL' },
        data: { status: 'APPROVED', approvedBy: actor },
      });
      if (claimed.count !== 1) return conflict('Bu istek daha önce işlendi.');
      const ids = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM orders WHERE restaurantId = ${input.restaurantId} AND sessionId = ${input.tableSessionId} AND status IN ('OPEN','PARTIALLY_PAID','PENDING_PAYMENT') FOR UPDATE`;
      if (ids.length > 1)
        return conflict('Bu masada birden fazla açık adisyon var. Lütfen kasada kontrol edin.');
      const order = ids.length
        ? await tx.order.findUniqueOrThrow({ where: { id: ids[0].id } })
        : await tx.order.create({
            data: { restaurantId: input.restaurantId, sessionId: input.tableSessionId, serviceFee: 0 },
          });
      if (
        !Array.isArray(req.items) ||
        !req.items.length ||
        req.items.some(
          (l) => !l || typeof l !== 'object' || Array.isArray(l) || typeof l.menuItemId !== 'string',
        )
      )
        return conflict('Sipariş kalemleri okunamadı.');
      const { priced, subtotal, discount } = await basket(
        tx,
        input.restaurantId,
        req.items as RequestedLine[],
        req.couponCode,
        true,
      );
      const held = await tx.payment.aggregate({
        where: { orderId: order.id, status: { in: ['INITIATED', 'PENDING'] } },
        _sum: { amount: true },
      });
      const delta = appendBill(order, subtotal, discount, toMinor(String(held._sum.amount ?? 0)));
      // New portions always get fresh kitchen tickets. Never alter the quantity/status of yesterday's or already paid food.
      await tx.orderItem.createMany({
        data: priced.map((l) => ({
          orderId: order.id,
          menuItemId: l.menuItemId,
          nameSnapshot: l.label,
          quantity: l.quantity,
          unitPriceSnapshot: fromMinor(l.unitPriceMinor),
          lineTotal: fromMinor(l.lineMinor),
          notes: l.notes,
          selectedOptions: l.selectedOptions,
          ...(delta.status === 'PAID' ? { paidQuantity: l.quantity, status: 'PAID' as const } : {}),
        })),
      });
      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          ...delta,
          ...(delta.status === 'PAID' ? { closedAt: new Date() } : {}),
          version: { increment: 1 },
        },
        include: { items: true },
      });
      await tx.orderRequest.update({ where: { id: req.id }, data: { orderId: updated.id } });
      return updated;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

// A previous payment may already have settled its bill while the kitchen was awaiting this final decision.
export function rejectRequest(
  input: { id: string; restaurantId: string; tableSessionId: string },
  actor?: string,
  reason?: string,
) {
  return prisma.$transaction(
    async (tx) => {
      const visit = await lockVisit(tx, input.restaurantId, input.tableSessionId, false);
      const changed = await tx.orderRequest.updateMany({
        where: {
          id: input.id,
          restaurantId: input.restaurantId,
          tableSessionId: input.tableSessionId,
          status: 'PENDING_APPROVAL',
        },
        data: { status: 'REJECTED', rejectedBy: actor, rejectedReason: reason },
      });
      if (changed.count !== 1) return conflict('Bu istek daha önce işlendi.');
      const cleaning = await scheduleVisitCleanupIfFinished(tx, {
        restaurantId: input.restaurantId,
        sessionId: input.tableSessionId,
        tableId: visit.tableId,
      });
      return { id: input.id, status: 'REJECTED' as const, cleaning, tableId: visit.tableId };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}

export function updateKitchenTicket(input: {
  orderItemId: string;
  restaurantId: string;
  sessionId: string;
  status: KitchenStatus;
  expectedStatus: KitchenStatus;
}) {
  return prisma.$transaction(
    async (tx) => {
      const visit = await lockVisit(tx, input.restaurantId, input.sessionId, false);
      const where = {
        id: input.orderItemId,
        order: { restaurantId: input.restaurantId, sessionId: input.sessionId },
      };
      const previous = await tx.orderItem.findFirst({ where, select: kitchenTicketSelect });
      if (!previous) throw new OrderWorkflowError(404, 'Mutfak fişi bulunamadı.');
      const before = previous.kitchenStatus;
      if (before === input.status)
        return { item: previous, changed: false, before, cleaning: false, tableId: visit.tableId };
      if (before !== input.expectedStatus || !allowedKitchenMoves[before].includes(input.status))
        return conflict('Mutfak fişi değişmiş veya bu geçişe izin verilmiyor. Listeyi yenileyin.');
      // Financial status and principal are separate: cancelling production never issues a refund or waives a bill.
      const item = await tx.orderItem.update({
        where,
        data: { kitchenStatus: input.status },
        select: kitchenTicketSelect,
      });
      const cleaning =
        (input.status === 'SERVED' || input.status === 'CANCELLED') &&
        (await scheduleVisitCleanupIfFinished(tx, {
          restaurantId: input.restaurantId,
          sessionId: input.sessionId,
          tableId: visit.tableId,
        }));
      return { item, changed: true, before, cleaning, tableId: visit.tableId };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
