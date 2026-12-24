import type { ClosingChannel, ClosingData, Counts } from '../../api/closing';
import { csvDocument, decimalCents } from './closing-csv';
export const labels: Record<ClosingChannel, string> = {
  cash: 'Nakit',
  terminal: 'Fiziksel POS',
  online: 'Çevrim içi',
  unspecified: 'Kanalı belirtilmemiş',
  unverified: 'Ortamı doğrulanamayan',
  demo: 'Test / sandbox',
};
export const countedChannels = ['cash', 'terminal', 'online'] as const;
export const todayInTurkey = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const tl = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
export function money(cents: number) {
  return tl.format(cents / 100);
}
export function parseCount(text: string): number | null {
  if (!text.trim()) return null;
  const m = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!m) throw new Error('Tutarı binlik ayırıcı kullanmadan yazın; örnek: 1250,50.');
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}
/** A daily working report, distinct from an immutable cashier count statement. */
export function currentClosingCsv(data: ClosingData, counts: Counts) {
  const columns = [
    'Rapor günü (TSİ)',
    'Rapor alınma zamanı (UTC)',
    'Para birimi',
    'Kanal',
    'İşlem',
    'Kapsam',
    'Kanaldaki adisyon (TL)',
    'Kanaldaki bahşiş (TL)',
    'Kanaldaki brüt (TL)',
    'Tahsilat toplamına dahil brüt (TL)',
    'Ekrandaki taslak sayım (TL)',
    'Fark: sayılan − kayıt (TL)',
  ];
  const rows = data.buckets.map((b) => {
    const counted = b.channel === 'cash' || b.channel === 'terminal' || b.channel === 'online';
    const observed = counted ? counts[b.channel as keyof Counts] : null;
    const included = counted || b.channel === 'unspecified';
    const scope = counted
      ? 'Dahil'
      : b.channel === 'unspecified'
        ? 'Dahil; nakit/POS ayrımı yok'
        : b.channel === 'demo'
          ? 'Hariç; test kaydı'
          : 'Hariç; ortam doğrulanmadı';
    return [
      data.day,
      data.generatedAt,
      data.currency,
      labels[b.channel],
      b.count,
      scope,
      decimalCents(b.principalCents),
      decimalCents(b.tipCents),
      decimalCents(b.grossCents),
      decimalCents(included ? b.grossCents : 0),
      decimalCents(observed),
      decimalCents(observed === null ? null : observed - b.grossCents),
    ];
  });
  return csvDocument([columns, ...rows]);
}
export function exportClosingCsv(data: ClosingData, counts: Counts) {
  downloadCsv(currentClosingCsv(data, counts), 'gun-sonu-' + data.day + '.csv');
}
export function downloadCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
