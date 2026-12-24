import { Router } from 'express';
import { paymentService } from '../services/payment.service.js';
import { env } from '../config/env.js';
import { iyzicoReturn } from './iyzico-return.js';

export const webhookRouter = Router();

webhookRouter.post('/iyzico/callback', iyzicoReturn(
  (token) => paymentService.confirmProviderCallback('iyzico', token),
  env.corsOrigins[0] ?? 'http://localhost:5173',
));
