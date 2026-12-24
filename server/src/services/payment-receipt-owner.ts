import { createHash } from 'node:crypto';
export type DispatchStage = 'READY' | 'CLAIMED' | 'BOUND' | 'UNKNOWN' | 'DECLINED' | 'WITHDRAWN';
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const validGrant = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 191;
const hash = (grant: string) =>
  createHash('sha256').update('table-guest-receipt-v1\0').update(grant).digest('hex');

/** Only middleware-resolved guest session IDs are accepted, never a request body or the QR/table session. */
export function checkoutMetadata(stage: DispatchStage, guestSessionId: string) {
  if (!validGrant(guestSessionId)) throw new TypeError('Missing trusted guest grant');
  return {
    checkoutDispatch: { version: 1, stage },
    receiptOwner: { version: 1, grantHash: hash(guestSessionId) },
  };
}
function storedHash(metadata: unknown) {
  if (!object(metadata) || !object(metadata.receiptOwner)) return null;
  const owner = metadata.receiptOwner;
  return owner.version === 1 &&
    typeof owner.grantHash === 'string' &&
    /^[a-f0-9]{64}$/.test(owner.grantHash)
    ? owner.grantHash
    : null;
}
/** Rebuild a strictly whitelisted internal envelope. Never propagate arbitrary old/client metadata. */
export function advanceCheckoutMetadata(stage: DispatchStage, p: { metadata: unknown }) {
  const key = storedHash(p.metadata);
  return {
    checkoutDispatch: { version: 1, stage },
    ...(key ? { receiptOwner: { version: 1, grantHash: key } } : {}),
  };
}
export function ownsGuestReceipt(
  p: { requestHash: string | null; metadata: unknown },
  guestSessionId: unknown,
): boolean {
  // Historical anonymous, register and malformed records have no recoverable private owner.
  return !!p.requestHash && validGrant(guestSessionId) && storedHash(p.metadata) === hash(guestSessionId);
}
