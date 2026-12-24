import './load-env.js';
import { browserDeployment } from './deployment.js';
import { readListener } from './listener.js';
const browser=browserDeployment(process.env);
const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  ...readListener(process.env),
  corsOrigin: browser.origins[0],
  corsOrigins: browser.origins,
  databaseUrl: process.env.DATABASE_URL ?? '',
  paymentProvider: browser.provider,
  iyzicoApiKey: process.env.IYZICO_API_KEY ?? '',
  iyzicoSecretKey: process.env.IYZICO_SECRET_KEY ?? '',
  iyzicoBaseUrl: process.env.IYZICO_BASE_URL ?? 'https://sandbox-api.iyzipay.com',
  iyzicoCallbackUrl: process.env.IYZICO_CALLBACK_URL ?? 'http://localhost:3000/api/webhooks/iyzico/callback',
  logLevel: process.env.LOG_LEVEL ?? (nodeEnv === 'production' ? 'info' : 'debug'),
  trustProxy: browser.trusted,
};
