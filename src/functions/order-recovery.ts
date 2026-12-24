// Tab-only receipt pointer. Never store the submitted name, choices, price, coupon, or order note here.
export type OrderRecovery = {
  requestKey: string;
  tableSessionId: string;
  startedAt: number;
};
const recoveryKey = (qr: string) => 'qr-restaurant:order-recovery:1:' + qr;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const recoveryExpired = (record: OrderRecovery, now = Date.now()) =>
  record.startedAt > now + 60_000 || now - record.startedAt >= 4 * 60 * 60_000;
export function readOrderRecovery(qr: string): OrderRecovery | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(recoveryKey(qr)) ?? 'null');
    if (
      !value ||
      typeof value.requestKey !== 'string' ||
      !uuid.test(value.requestKey) ||
      typeof value.tableSessionId !== 'string' ||
      !value.tableSessionId.length ||
      value.tableSessionId.length > 128 ||
      !Number.isSafeInteger(value.startedAt) ||
      value.startedAt <= 0
    )
      return null;
    return {
      requestKey: value.requestKey,
      tableSessionId: value.tableSessionId,
      startedAt: value.startedAt,
    };
  } catch {
    return null;
  }
}
export function markOrderRecovery(qr: string, record: OrderRecovery) {
  // Persist before sending: if storage is unavailable, no new write is attempted.
  sessionStorage.setItem(recoveryKey(qr), JSON.stringify(record));
}
export function clearOrderRecovery(qr: string, requestKey: string) {
  try {
    if (readOrderRecovery(qr)?.requestKey === requestKey) sessionStorage.removeItem(recoveryKey(qr));
  } catch {
    /* A subsequent read-only lookup can still resolve an old pointer. */
  }
}
