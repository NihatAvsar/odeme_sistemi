/** All balance, gateway and tip arithmetic uses integer kuruş. Columns are DECIMAL(10,2). */
export type MoneyValue = string | number | { toString(): string };
export const MAX_MINOR = 9_999_999_999;
export function toMinor(v: MoneyValue): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(v));
  if (!m) throw new RangeError('Negatif veya iki ondalık basamağı aşan tutar.');
  const n = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(n) || n > MAX_MINOR) throw new RangeError('Desteklenmeyen tutar.');
  return n;
}
export function fromMinor(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_MINOR) throw new RangeError('Geçersiz kuruş tutarı.');
  return Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0');
}
