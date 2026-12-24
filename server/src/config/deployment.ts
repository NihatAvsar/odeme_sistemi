import { isIP } from 'node:net';
/** Cookie-backed staff and guest clients must share a site with their API. */
export function browserDeployment(config: NodeJS.ProcessEnv) {
  const prod = config.NODE_ENV === 'production';
  const raw = config.CORS_ORIGIN ?? (prod ? '' : 'http://localhost:5173');
  const origins = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((v) => {
      let u: URL;
      try {
        u = new URL(v);
      } catch {
        throw new Error('CORS_ORIGIN must contain exact origins');
      }
      if (
        !['https:', 'http:'].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        u.pathname !== '/' ||
        u.hostname.includes('*') ||
        (prod && u.protocol !== 'https:')
      )
        throw new Error('CORS_ORIGIN must contain exact secure browser origins');
      return u.origin;
    });
  if (!origins.length) throw new Error('Set CORS_ORIGIN explicitly in production');
  const rawProxy = config.TRUST_PROXY?.trim() ?? 'false';
  let trusted: false | string[] | number = false;
  if (rawProxy === 'true' && !prod) trusted = 1;
  else if (rawProxy !== 'false' && rawProxy !== '') {
    const ips = rawProxy.split(',').map((x) => x.trim());
    for (const ip of ips) {
      if (ip === 'loopback') continue;
      const parts = ip.split('/'),
        version = isIP(parts[0]),
        bits = version === 4 ? 32 : 128;
      if (
        !version ||
        parts.length > 2 ||
        (parts[1] !== undefined &&
          (!/^\d{1,3}$/.test(parts[1]) || Number(parts[1]) <= 0 || Number(parts[1]) > bits))
      )
        throw new Error('TRUST_PROXY must name loopback or explicit trusted proxy IP/CIDR addresses');
    }
    trusted = ips;
  }
  const provider = config.PAYMENT_PROVIDER ?? (prod ? 'disabled' : 'mock-stripe');
  if (prod && !['disabled', 'iyzico'].includes(provider))
    throw new Error('Production must use disabled or explicitly configured iyzico sandbox payments');
  if (prod && provider === 'iyzico') {
    const base = config.IYZICO_BASE_URL ?? 'https://sandbox-api.iyzipay.com';
    if (
      !config.IYZICO_API_KEY?.startsWith('sandbox-') ||
      !config.IYZICO_SECRET_KEY?.startsWith('sandbox-') ||
      !['https://sandbox-api.iyzipay.com', 'https://sandbox-api.iyzipay.com/'].includes(base)
    )
      throw new Error('Only configured sandbox checkout is supported; live endpoints are not accepted');
    let cb: URL;
    try {
      cb = new URL(config.IYZICO_CALLBACK_URL ?? '');
    } catch {
      throw new Error('Explicit HTTPS checkout callback required');
    }
    if (
      cb.protocol !== 'https:' ||
      cb.username ||
      cb.password ||
      cb.search ||
      cb.hash ||
      cb.pathname !== '/api/webhooks/iyzico/callback'
    )
      throw new Error('HTTPS callback must use /api/webhooks/iyzico/callback');
  }
  return { origins: [...new Set(origins)], trusted, provider };
}
