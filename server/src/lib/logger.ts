import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
const priority = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof priority;
const routes = [
  '/health',
  '/ready',
  '/metrics',
  '/api/staff',
  '/api/admin',
  '/api/payments',
  '/api/orders',
  '/api/tables',
  '/api/menu',
  '/api/order-requests',
  '/api/promotions',
  '/api/webhooks',
];
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const codes = new Set([
  'FORBIDDEN',
  'INVALID_BODY',
  'BODY_LIMIT',
  'NOT_FOUND',
  'RECORD_CONFLICT',
  'SERVICE_UNAVAILABLE',
  'TRANSACTION_UNCONFIRMED',
  'INTERNAL_ERROR',
  'PAYMENT_STATUS_UNVERIFIED',
]);
const events = [
  'request started',
  'request completed',
  'request failed',
  'Expired session cleanup deferred',
] as const;
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const safeMethod = (v: unknown): string => (typeof v === 'string' && methods.has(v) ? v : 'OTHER');
export function safeRequestPath(path: string) {
  return routes.find((r) => r === path || path.startsWith(r + '/')) ?? '[unmatched]';
}
// Allow only flat, validated technical values. A sensitive value under an innocent key is still sensitive.
export function sanitizeLogValue(value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!value || typeof value !== 'object') return out;
  const v = value as Record<string, unknown>;
  if (typeof v.requestId === 'string' && uuid.test(v.requestId)) out.requestId = v.requestId;
  if ('path' in v) out.path = typeof v.path === 'string' ? safeRequestPath(v.path) : '[unmatched]';
  if ('method' in v) out.method = safeMethod(v.method);
  if (
    typeof v.statusCode === 'number' &&
    Number.isInteger(v.statusCode) &&
    v.statusCode >= 100 &&
    v.statusCode <= 599
  )
    out.statusCode = v.statusCode;
  if (
    typeof v.durationMs === 'number' &&
    Number.isSafeInteger(v.durationMs) &&
    v.durationMs >= 0 &&
    v.durationMs <= 86400000
  )
    out.durationMs = v.durationMs;
  if (typeof v.code === 'string') out.code = codes.has(v.code) ? v.code : 'REQUEST_REJECTED';
  return out;
}
export function log(level: Level, event: (typeof events)[number], fields: Record<string, unknown> = {}) {
  const configured = env.logLevel in priority ? (env.logLevel as Level) : 'info';
  if (priority[level] < priority[configured]) return;
  const message = events.includes(event) ? event : 'request completed';
  const line = JSON.stringify({
    time: new Date().toISOString(),
    level,
    message,
    ...sanitizeLogValue(fields),
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
export type RequestWithId = Request & { requestId?: string };
export function requestLogger(req: RequestWithId, res: Response, next: NextFunction) {
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  const started = Date.now(),
    path = safeRequestPath(req.path),
    method = safeMethod(req.method);
  log('info', 'request started', { requestId, path, method });
  res.once('finish', () =>
    log(res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', 'request completed', {
      requestId,
      method,
      path,
      statusCode: res.statusCode,
      durationMs: Date.now() - started,
    }),
  );
  next();
}
