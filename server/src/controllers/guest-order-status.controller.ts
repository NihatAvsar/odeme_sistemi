import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { guestVisit } from '../middleware/guest-auth.js';
import { requireBrowserMarker } from '../middleware/browser-request.js';
import { guestOrderReference } from '../services/guest-order-reference.js';

export const guestOrderStatusRouter = Router();
// A read-only, device-bound lookup. Neither the opaque key nor a QR token appears in the URL.
guestOrderStatusRouter.get('/status', requireBrowserMarker, async (req, res, next) => {
  try {
    const visit = await guestVisit(req, res);
    if (!visit) return;
    const key = z.uuid().safeParse(req.get('X-Order-Request-Key'));
    if (!key.success || visit.tableSession.status !== 'OPEN') {
      res.status(404).json({
        message: 'Bu cihazın açık masa oturumunda kayıt bulunamadı.',
      });
      return;
    }
    const row = await prisma.orderRequest.findFirst({
      where: {
        id: guestOrderReference(key.data, visit.id).id,
        restaurantId: visit.tableSession.restaurantId,
        tableSessionId: visit.tableSessionId,
      },
      select: { id: true, tableSessionId: true, status: true },
    });
    if (!row) {
      res.status(404).json({
        message: 'Bu cihazın açık masa oturumunda kayıt bulunamadı.',
      });
      return;
    }
    res.json(row);
  } catch (error) {
    next(error);
  }
});
