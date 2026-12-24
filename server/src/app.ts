import cors from 'cors';
import express from 'express';
import { adminRouter } from './controllers/admin.controller.js';
import { menuRouter } from './controllers/menu.controller.js';
import { guestOrderStatusRouter } from './controllers/guest-order-status.controller.js';
import { orderRequestsRouter } from './controllers/order-requests.controller.js';
import { paymentsRouter } from './controllers/payments.controller.js';
import { webhookRouter } from './controllers/webhook.controller.js';
import { ordersRouter } from './controllers/orders.controller.js';
import { tablesRouter } from './controllers/tables.controller.js';
import { staffRouter } from './controllers/staff.controller.js';
import { promotionsRouter } from './controllers/promotions.controller.js';
import { tableActionsRouter } from './controllers/table-actions.controller.js';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { requestLogger } from './lib/logger.js';
import { metricsMiddleware, renderMetrics } from './lib/metrics.js';
import { createRateLimit } from './middleware/rate-limit.js';
import { securityHeaders, secureTransport } from './middleware/security.js';
import { isProviderCallback, protectBrowserWrites } from './middleware/browser-request.js';
import { createErrorHandler } from './middleware/error-handler.js';
import { createReadinessHandler } from './lib/readiness.js';

const globalRateLimit = createRateLimit({ name: 'global', windowMs: 60_000, max: 300 });
const adminRateLimit = createRateLimit({ name: 'admin', windowMs: 60_000, max: 120 });
const paymentRateLimit = createRateLimit({ name: 'payments', windowMs: 60_000, max: 40 });
const webhookRateLimit = createRateLimit({ name: 'webhooks', windowMs: 60_000, max: 120 });
const orderRequestRateLimit = createRateLimit({ name: 'order_requests', windowMs: 60_000, max: 30 });
const tableActionRateLimit = createRateLimit({ name: 'table_actions', windowMs: 60_000, max: 30 });
const promotionRateLimit = createRateLimit({ name: 'promotions', windowMs: 60_000, max: 60 });

function corsOrigin(origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) {
  if (!origin || env.corsOrigins.includes(origin)) {
    callback(null, true);
    return;
  }

  callback(new Error('CORS origin not allowed'));
}

export function createApp() {
  const app = express();

  if (env.trustProxy) app.set('trust proxy', env.trustProxy);

  app.use(securityHeaders);
  app.use(requestLogger);
  app.use(metricsMiddleware);
  app.use(secureTransport);
  const trustedCors = cors({ origin: corsOrigin, credentials: true });
  app.use((req, res, next) => isProviderCallback(req) ? next() : trustedCors(req, res, next));
  app.use(protectBrowserWrites);
  app.use('/api', (_req, res, next) => { res.setHeader('cache-control', 'no-store'); next(); });
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(globalRateLimit);

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/ready', createReadinessHandler(prisma));

  // Process-wide metrics are not a tenant-scoped resource.
  if (!env.isProduction) app.get('/metrics', (_req, res) => {
    res.type('text/plain').send(renderMetrics());
  });

  app.use('/api/payments', paymentRateLimit, paymentsRouter);
  app.use('/api/menu', menuRouter);
  app.use('/api/order-requests', orderRequestRateLimit, guestOrderStatusRouter, orderRequestsRouter);
  app.use('/api/tables', tablesRouter);
  app.use('/api/tables', tableActionRateLimit, tableActionsRouter);
  app.use('/api/admin', adminRateLimit, adminRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/promotions', promotionRateLimit, promotionsRouter);
  app.use('/api/webhooks', webhookRateLimit, webhookRouter);

  app.use(createErrorHandler());

  return app;
}
