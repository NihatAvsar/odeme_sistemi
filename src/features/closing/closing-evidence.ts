import type { CountLine, SavedCheck } from '../../api/closing';
import { labels } from './closing-display';
import { csvDocument, decimalCents, spreadsheetText } from './closing-csv';

const dateTime = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  dateStyle: 'short',
  timeStyle: 'medium',
});

export function localCheckTime(iso: string) {
  return dateTime.format(new Date(iso));
}

export function countOutcome(row: CountLine): 'Sayılmadı' | 'Eşleşiyor' | 'Fazla' | 'Eksik' {
  if (row.observedCents === null || row.differenceCents === null) return 'Sayılmadı';
  return row.differenceCents === 0 ? 'Eşleşiyor' : row.differenceCents > 0 ? 'Fazla' : 'Eksik';
}

export function describeCoverage(rows: CountLine[]) {
  const measured = rows.filter((r) => r.observedCents !== null && r.differenceCents !== null);
  const unmatched = measured.filter((r) => r.differenceCents !== 0).length;
  // Opposite variances in two channels do not cancel one another out.
  return {
    measured: measured.length,
    total: rows.length,
    unmatched,
    status: !measured.length
      ? 'Kanal sayılmadı'
      : unmatched
        ? unmatched + ' kanalda fark var'
        : measured.length < rows.length
          ? 'Sayılan kanallar eşleşiyor'
          : 'Tüm kanallar eşleşiyor',
  };
}

/** Takes only the immutable saved observation, never current ledger totals or draft input. */
export function savedCheckCsv(check: SavedCheck) {
  const headers = [
    'Rapor günü',
    'Kayıt zamanı (TSİ)',
    'Sayım no',
    'Sayımı yapan',
    'Kanal',
    'Para birimi',
    'Kayıt anındaki brüt (TL)',
    'Sayılan (TL)',
    'Fark: sayılan − kayıt (TL)',
    'Durum',
    'Sayım notu',
  ];
  const rows = check.observation.differences.map((line) => [
    check.businessDay,
    localCheckTime(check.createdAt),
    check.id,
    spreadsheetText(check.recordedByName),
    labels[line.channel],
    'TRY',
    decimalCents(line.recordedCents),
    decimalCents(line.observedCents),
    decimalCents(line.differenceCents),
    countOutcome(line),
    spreadsheetText(check.observation.note),
  ]);
  return csvDocument([headers, ...rows]);
}
