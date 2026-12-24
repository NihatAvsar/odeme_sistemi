import type { Request, Response, NextFunction } from 'express';
// This notification does not use any browser credentials: the provider result is retrieved independently.
export const isProviderCallback = (req: Request) =>
  req.method === 'POST' && req.path === '/api/webhooks/iyzico/callback';
export function requireBrowserMarker(req: Request, res: Response, next: NextFunction) {
  if (req.get('x-requested-with') !== 'restaurant-app') {
    res
      .status(403)
      .json({ code: 'BROWSER_REQUEST_REQUIRED', message: 'İstek doğrulanamadı. Sayfayı yenileyin.' });
    return;
  }
  next();
}
export function protectBrowserWrites(req: Request, res: Response, next: NextFunction) {
  if (
    !req.path.startsWith('/api/') ||
    ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
    isProviderCallback(req)
  ) {
    next();
    return;
  }
  requireBrowserMarker(req, res, next);
}
