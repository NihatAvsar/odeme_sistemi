import { ownsGuestReceipt } from '../services/payment-receipt-owner.js';
import type { Request, Response, NextFunction } from 'express';
import { resolveGuest } from '../auth/guest-session.js';
import { prisma } from '../lib/prisma.js';
export async function guestVisit(req: Request, res: Response) {
  const visit = await resolveGuest(req.headers.cookie);
  if (!visit) {
    res.status(401).json({ code: 'GUEST_VISIT_REQUIRED', message: 'Masadaki QR kodunu yeniden okutun.' });
    return null;
  }
  return visit;
}
export const requireGuestOrder = async (req: Request, res: Response, next: NextFunction) => {
  const visit = await guestVisit(req, res);
  if (!visit) return;
  const id: unknown = req.params.orderId ?? req.body?.orderId;
  const row =
    typeof id === 'string' &&
    (await prisma.order.findFirst({ where: { id, sessionId: visit.tableSessionId }, select: { id: true } }));
  if (!row) {
    res.status(404).json({ message: 'Sipariş bulunamadı.' });
    return;
  }
  res.locals.guestSessionId = visit.id;
  next();
};
export const requireGuestPayment = async (req: Request, res: Response, next: NextFunction) => {
  const visit = await guestVisit(req, res);
  if (!visit) return;
  const id: unknown = req.params.paymentId ?? req.body?.paymentId;
  const row =
    typeof id === 'string' &&
    (await prisma.payment.findFirst({
      where: { id, order: { sessionId: visit.tableSessionId } },
      select: { id: true, requestHash: true, metadata: true },
    }));
  if (!row || !ownsGuestReceipt(row, visit.id)) {
    res.status(404).json({ message: 'Ödeme bulunamadı.' });
    return;
  }
  res.locals.guestSessionId = visit.id;
  next();
};
