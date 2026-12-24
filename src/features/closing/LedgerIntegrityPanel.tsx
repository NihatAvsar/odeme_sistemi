import { useEffect, useRef, useState } from 'react';
import { getBillIntegrity, type BillIntegrity } from '../../api/bill-integrity';
import { formatMoney } from '../../functions/currency';

const reason: Record<BillIntegrity['issues'][number], string> = {
  BILL_BALANCE: 'Toplam, ödenen ana para ve kalan bakiye uyuşmuyor.',
  BILL_LINE: 'Bir adisyon kaleminin adedi, ödenmiş adedi veya birim fiyatı doğrulanamadı.',
  POSTED_TOTAL: 'Başarılı tahsilatların ana para toplamı adisyona işlenen ödemeden farklı.',
  RECEIPT_EVIDENCE: 'Bir tahsilatın para birimi, tutarı veya işlem tarihi doğrulanamadı.',
  LEGACY_HOLD: 'Eski bir bekleyen ödemenin hangi isteğe ait olduğu doğrulanamıyor.',
  RESERVED_TOTAL: 'Bekleyen ödemelerin tutarı veya para birimi mevcut bakiyeyle uyuşmuyor.',
  RESERVED_ITEMS: 'Bekleyen ödemelerin ayırdığı ürün adedi veya tutarı adisyon kalemleriyle uyuşmuyor.',
  CHECK_LIMIT: 'Bu adisyon hızlı kontrol sınırını aşıyor; kısmi bir sonuç gösterilmedi.',
};
const money = (cents: number | null) => (cents === null ? 'Doğrulanamadı' : formatMoney(cents / 100));

export function LedgerIntegrityPanel({ tableId, orderId }: { tableId: string; orderId: string }) {
  const [report, setReport] = useState<BillIntegrity | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const check = async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError('');
    setReport(null);
    try {
      const result = await getBillIntegrity(tableId, orderId, controller.signal);
      if (!controller.signal.aborted) setReport(result);
    } catch (error) {
      if (!controller.signal.aborted)
        setError(error instanceof Error ? error.message : 'Kontrol tamamlanamadı.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <section aria-label="Adisyon kontrolü" className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-900">Adisyon kontrolü</h2>
          <p className="mt-1 text-sm text-slate-600">
            Adisyonu tahsilat kayıtları ve bekleyen ödemelerle karşılaştırın. Bu işlem para çekmez, kayıt
            değiştirmez.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void check()}
          disabled={busy}
          className="min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
        >
          {busy ? 'Kontrol ediliyor…' : report ? 'Yeniden kontrol et' : 'Kayıtları karşılaştır'}
        </button>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {error && <p className="mt-3 text-sm text-amber-800">{error}</p>}
        {report && (
          <div className="mt-3 space-y-2 text-sm">
            <p
              className={
                report.state === 'ALIGNED' ? 'font-semibold text-emerald-800' : 'font-semibold text-amber-800'
              }
            >
              {report.state === 'ALIGNED'
                ? 'Kayıtlar birbiriyle uyumlu.'
                : report.state === 'LIMIT_REACHED'
                  ? 'Hızlı kontrol tamamlanamadı.'
                  : 'Kasada karşılaştırılması gereken kayıt var.'}
            </p>
            {report.issues.length > 0 && (
              <ul className="list-disc space-y-1 ps-5 text-slate-700">
                {report.issues.map((issue) => (
                  <li key={issue}>{reason[issue]}</li>
                ))}
              </ul>
            )}
            {report.balance && (
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-5">
                {(
                  [
                    ['Adisyon toplamı', report.balance.totalCents],
                    ['Adisyonda ödenen', report.balance.paidCents],
                    ['Tahsilatlarda ana para', report.balance.postedPrincipalCents],
                    ['Kalan ana para', report.balance.remainingCents],
                    ['Bekleyen ana para', report.balance.reservedPrincipalCents],
                  ] as const
                ).map(([label, value]) => (
                  <div className="rounded-xl bg-slate-50 px-3 py-2" key={label}>
                    <dt className="text-xs text-slate-600">{label}</dt>
                    <dd className="mt-1 font-semibold text-slate-900">{money(value)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {report.state === 'ALIGNED' && (report.balance?.reservedPrincipalCents ?? 0) > 0 && (
              <p className="text-slate-600">Bekleyen ana para, sonuçlanmamış bir ödemeye ayrılmıştır. Bu tutarı ikinci kez tahsil etmeyin.</p>
            )}
            {report.state !== 'ALIGNED' && (
              <p className="text-slate-600">
                Yeni tahsilattan önce kasa fişleriyle ve gerekiyorsa sağlayıcı kaydıyla karşılaştırın.
              </p>
            )}
            <p className="text-xs text-slate-500">
              Yerel kayıtlar ·{' '}
              {new Intl.DateTimeFormat('tr-TR', {
                timeZone: 'Europe/Istanbul',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              }).format(new Date(report.checkedAt))}{' '}
              (Türkiye saati). Bahşiş ana paraya dahil değildir.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
