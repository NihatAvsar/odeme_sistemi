import { createHash, createHmac } from 'node:crypto';

/**
 * The browser-only random key never appears in the order's public ID. The stable prefix lets
 * the transaction recognize this same attempt after a guest cookie rotates; the suffix binds
 * recovery to the original device's guest session. No names, order contents or cookie tokens.
 */
export const guestOrderPrefix = (requestKey: string) =>
  'ord2-' + createHash('sha256').update(requestKey, 'ascii').digest('hex') + '.';
export function guestOrderReference(requestKey: string, guestId: string) {
  const prefix = guestOrderPrefix(requestKey);
  const scope = createHmac('sha256', requestKey)
    .update('guest-order-v1:' + guestId, 'utf8')
    .digest('base64url');
  return { prefix, id: prefix + scope };
}
