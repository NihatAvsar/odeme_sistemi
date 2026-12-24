// Only a digest and a random key are persisted; diner names and order notes are not stored in this tab.
const key = (token: string) => 'qr-restaurant:basket:1:' + token;
const last = (sessionId: string) => 'qr-restaurant:order-status:1:' + sessionId;
export async function orderRequestKey(token: string, input: unknown): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input))),
  );
  const fingerprint = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const previous = JSON.parse(sessionStorage.getItem(key(token)) ?? 'null');
    if (previous?.fingerprint === fingerprint && typeof previous.id === 'string') return previous.id;
    const id = crypto.randomUUID();
    sessionStorage.setItem(key(token), JSON.stringify({ id, fingerprint }));
    return id;
  } catch {
    throw new Error('Aynı siparişin tekrar gönderilmemesi için tarayıcının oturum depolamasına izin verin.');
  }
}
export function forgetBasketKey(token: string) {
  try { sessionStorage.removeItem(key(token)); } catch { /* Safe if already removed. */ }
}
export function finishOrderRequest(token: string, sessionId: string, id: string) {
  try {
    sessionStorage.setItem(last(sessionId), id);
    sessionStorage.removeItem(key(token));
  } catch {
    /* Order was saved. */
  }
}
export function lastOrderRequest(sessionId: string): string | null {
  try {
    return sessionStorage.getItem(last(sessionId));
  } catch {
    return null;
  }
}
