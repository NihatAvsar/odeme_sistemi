import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { getAuditRequestContext } from '../lib/audit.js';
import { allowRoles, staffOf } from '../middleware/admin-auth.js';
import { createRateLimit } from '../middleware/rate-limit.js';
import { isProviderId } from '../providers/payment-provider.interface.js';
import { isSandboxConfigured } from '../providers/iyzico-payment-provider.js';
import { PaymentError } from '../services/payment-domain.js';
import { listPaymentReviews, reviewWindow } from '../services/payment-review.js';
import { paymentService } from '../services/payment.service.js';

const canRecheck = () => env.paymentProvider === 'iyzico' && isSandboxConfigured();
export const paymentReviewRouter = Router();
paymentReviewRouter.use(allowRoles('OWNER', 'CASHIER'));
paymentReviewRouter.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

paymentReviewRouter.get('/', async (req, res, next) => {
  try {
    let query: ReturnType<typeof reviewWindow>;
    try { query = reviewWindow(req.query); }
    catch { res.status(400).json({ code: 'INVALID_REVIEW_RANGE', message: 'Geçerli bir aralık seçin (en fazla 31 gün).' }); return; }
    res.json(await listPaymentReviews(prisma, staffOf(req).restaurantId, query, canRecheck()));
  } catch (error) { next(error); }
});

paymentReviewRouter.post('/:paymentId/recheck', createRateLimit({ name: 'staff_provider_recheck', windowMs: 60_000, max: 12 }),
  async (req, res, next) => {
    const id = req.params.paymentId;
    if (!isProviderId(id) || Object.keys(req.query).length || req.body == null || Array.isArray(req.body)
        || typeof req.body !== 'object' || Object.keys(req.body).length) {
      res.status(400).json({ code: 'INVALID_RECHECK', message: 'Yalnızca seçilen işlem yeniden sorgulanabilir.' }); return;
    }
    try {
      if (!canRecheck()) throw new PaymentError('SANDBOX_NOT_CONFIGURED', 'iyzico test ortamı yapılandırılmamış. İşlem değiştirilmedi.', 503);
      const { id: paymentId, status } = await paymentService.recheckPendingForStaff(staffOf(req).restaurantId, id, getAuditRequestContext(req));
      res.json({ id: paymentId, status });
    } catch (error) {
      if (error instanceof PaymentError) { res.status(error.statusCode).json({ code: error.code, message: error.message }); return; }
      next(error);
    }
  });
