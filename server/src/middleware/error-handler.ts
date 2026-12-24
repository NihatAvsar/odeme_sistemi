import type { NextFunction, Response } from 'express';
import { log, safeRequestPath, type RequestWithId } from '../lib/logger.js';
import { PaymentError } from '../services/payment-domain.js';
import { ProviderResultUncertain } from '../providers/payment-provider.interface.js';
type ErrorHandlerOptions = { isProduction?: boolean };
type PublicFailure = { status: number; code: string; message: string };
function describe(error: unknown): PublicFailure {
  if (error instanceof PaymentError)
    return { status: error.statusCode, code: error.code, message: error.message };
  if (error instanceof ProviderResultUncertain)
    return {
      status: 503,
      code: 'PAYMENT_STATUS_UNVERIFIED',
      message: 'Ödeme sağlayıcıdan doğrulanamadı. Tekrar ödemeden işlem durumunu kontrol edin.',
    };
  if (error instanceof Error && error.message === 'CORS origin not allowed')
    return { status: 403, code: 'FORBIDDEN', message: 'Bu kaynaktan isteğe izin verilmiyor.' };
  const kind = error && typeof error === 'object' && 'type' in error ? error.type : undefined;
  if (kind === 'entity.parse.failed')
    return { status: 400, code: 'INVALID_BODY', message: 'İstek verisi okunamadı.' };
  if (kind === 'entity.too.large')
    return { status: 413, code: 'BODY_LIMIT', message: 'İstek verisi çok büyük.' };
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  // A driver transaction-expiry response is not evidence that a previous request with the same
  // key was never committed. Tell clients to check the existing record, not start a new payment.
  if (code === 'P2028')
    return { status: 503, code: 'TRANSACTION_UNCONFIRMED', message: 'İşlem sonucu doğrulanamadı. Yeni bir tahsilat başlatmadan önce mevcut işlemin durumunu kontrol edin.' };
  if (code === 'P2025') return { status: 404, code: 'NOT_FOUND', message: 'Kayıt bulunamadı.' };
  if (code === 'P2002' || code === 'P2003' || code === 'P2034')
    return {
      status: 409,
      code: 'RECORD_CONFLICT',
      message: 'Kayıt değişmiş veya kullanılıyor. Güncel durumu kontrol edin.',
    };
  if (
    typeof code === 'string' &&
    ['P1000', 'P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'ECONNREFUSED', 'ETIMEDOUT'].includes(code)
  )
    return { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Hizmet geçici olarak kullanılamıyor.' };
  return { status: 500, code: 'INTERNAL_ERROR', message: 'İşlem sonucu alınamadı. Yeniden göndermeden önce güncel durumu kontrol edin.' };
}
export function createErrorHandler(_options: ErrorHandlerOptions = {}) {
  return (error: unknown, req: RequestWithId, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const { status, code, message } = describe(error);
    // No raw driver messages, SQL, stack traces, requests or payment tokens in logs.
    log(status >= 500 ? 'error' : 'warn', 'request failed', {
      requestId: req.requestId,
      method: req.method,
      path: safeRequestPath(req.path),
      statusCode: status,
      code,
    });
    res.status(status).json({ message, code, requestId: req.requestId });
  };
}
export type ExpressErrorHandler = ReturnType<typeof createErrorHandler>;
