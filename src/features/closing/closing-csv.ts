// Reports are opened in Turkish locale spreadsheet apps: semicolon columns, decimal comma,
// UTF-8 BOM. Blank means no observation and differs from the number 0. Negative variance
// remains numeric, while untrusted labels/notes can never become spreadsheet formulas.
export function decimalCents(cents: number | null): string {
  if (cents === null) return '';
  if (!Number.isSafeInteger(cents)) throw new RangeError('Geçersiz kuruş değeri.');
  const n = BigInt(Math.abs(cents));
  return (cents < 0 ? '-' : '') + n / 100n + ',' + String(n % 100n).padStart(2, '0');
}
export function spreadsheetText(value: string): string {
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  return /^[\s\p{Cf}]*[=+@\-＝＋－＠]/u.test(clean) || /^[\t\r\n]/.test(clean) ? "'" + clean : clean;
}
export function csvDocument(rows: (string | number)[][]): string {
  const quote = (cell: string | number) => '"' + String(cell).replaceAll('"', '""') + '"';
  return '\uFEFF' + rows.map((row) => row.map(quote).join(';')).join('\r\n');
}
