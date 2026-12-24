import type { RequestHandler } from 'express';
import { isCheckoutToken } from '../providers/iyzico-checkout-result.js';

type Retrieve = (token: string) => Promise<{ payment: { id: string } }>;

/** The browser posts a lookup key, not a trusted payment result. */
export function iyzicoReturn(retrieve: Retrieve, frontendOrigin: string): RequestHandler {
  return async (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    try {
      const token: unknown = req.body?.token;
      if (!isCheckoutToken(token)) {
        res.status(400).json({ code: 'INVALID_CHECKOUT_TOKEN', message: 'Geçerli bir ödeme formu bulunamadı.' });
        return;
      }
      const { payment } = await retrieve(token);
      // The receipt page queries guest-scoped local status. This URL alone proves nothing.
      const receipt = new URL('/checkout/success', frontendOrigin);
      receipt.searchParams.set('paymentId', payment.id);
      res.redirect(303, receipt.href);
    } catch (error) { next(error); }
  };
}
