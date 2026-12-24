import { Router, type Request, type Response, type NextFunction } from 'express';
import { paymentService } from '../services/payment.service.js';
import { PaymentError } from '../services/payment-domain.js';
import { getAuditRequestContext } from '../lib/audit.js';
import { validate } from '../middleware/validate.js';
import { requireGuestOrder, requireGuestPayment } from '../middleware/guest-auth.js';
import { paymentQuoteBody, paymentConfirmBody, paymentInitiateBody } from '../schemas/payment.js';
import { params } from '../schemas/api.js';
export const paymentsRouter = Router();
paymentsRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.vary('Cookie');
  next();
});
function guestContext(req: Request, res: Response) {
  const guestSessionId: unknown = res.locals.guestSessionId;
  if (typeof guestSessionId !== 'string' || !guestSessionId)
    throw new PaymentError('GUEST_VISIT_REQUIRED', 'Masadaki QR kodunu yeniden okutun.', 401);
  return { ...getAuditRequestContext(req), guestSessionId };
}
type Handler = (req: Request, res: Response) => Promise<unknown>;
function endpoint(handler: Handler) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await handler(req, res);
    } catch (e) {
      if (e instanceof PaymentError) {
        res.status(e.statusCode).json({ code: e.code, message: e.message });
        return;
      }
      next(e);
    }
  };
}
paymentsRouter.post(
  '/quote',
  validate({ body: paymentQuoteBody }),
  requireGuestOrder,
  endpoint(async (req, res) => res.json(await paymentService.quote(req.body))),
);
paymentsRouter.post(
  '/initiate',
  validate({ body: paymentInitiateBody }),
  requireGuestOrder,
  endpoint(async (req, res) =>
    res.status(201).json(await paymentService.initiate(req.body, guestContext(req, res))),
  ),
);
paymentsRouter.post(
  '/confirm',
  validate({ body: paymentConfirmBody }),
  requireGuestPayment,
  endpoint(async (req, res) => res.json(await paymentService.confirm(req.body, guestContext(req, res)))),
);
paymentsRouter.get(
  '/:paymentId/status',
  validate({ params: params.paymentId }),
  requireGuestPayment,
  endpoint(async (req, res) =>
    res.json(
      await paymentService.status(String(req.params.paymentId), guestContext(req, res).guestSessionId),
    ),
  ),
);
