import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getPaymentStatus, type PaymentReceipt } from '../../api/payments';
import { formatMoney } from '../../functions/currency';
import { forgetAttempt, readAttempt, receiptReturn, receiptStage } from '../../functions/checkout';

const copy = {
  checking: ['Ödeme kontrol ediliyor', 'Restoranın ödeme kaydı okunuyor.'],
  success: ['Ödeme alındı', 'Aşağıdaki tutar restoranın ödeme kaydında doğrulandı.'],
  pending: [
    'Ödeme henüz sonuçlanmadı',
    'Aynı tutarı tekrar ödemeyin. Bu ekranı yenilemek yeni bir tahsilat başlatmaz.',
  ],
  failed: [
    'Ödeme tamamlanmadı',
    'Bu deneme için adisyondan bir tutar düşülmedi. Güncel bakiye için masaya dönebilirsiniz.',
  ],
  refunded: ['Ödeme iade edildi', 'Restoran kaydı bu ödemenin iade edildiğini gösteriyor.'],
  unverified: [
    'Ödeme doğrulanamadı',
    'Bu sayfa tek başına ödeme belgesi değildir. Ödemeyi başlattığınız tarayıcıda açın veya yeniden ödeme yapmadan kasadan kontrol edin.',
  ],
} as const;
export function PaymentSuccessPage() {
  const { search } = useLocation();
  const raw = new URLSearchParams(search).get('paymentId') ?? '';
  const id = /^[a-zA-Z0-9_-]{1,128}$/.test(raw) ? raw : '';
  const [serial, setSerial] = useState(0);
  const [loaded, setLoaded] = useState<{ id: string; serial: number; receipt?: PaymentReceipt } | null>(null);
  const back = id ? receiptReturn(id) : null;
  useEffect(() => {
    if (!id) return;
    let live = true,
      timer: number | undefined,
      tries = 0;
    const load = async () => {
      try {
        const r = await getPaymentStatus(id);
        if (!live) return;
        if (
          r.id !== id ||
          r.currency !== 'TRY' ||
          ![r.amount, r.tipAmount].every((n) => n != null && Number.isFinite(Number(n)) && Number(n) >= 0)
        )
          throw new Error();
        setLoaded({ id, serial, receipt: r });
        const stage = receiptStage(r.status);
        if (stage === 'pending' && ++tries < 12) timer = window.setTimeout(() => void load(), 2500);
        if (['success', 'failed', 'refunded'].includes(stage)) {
          const ret = receiptReturn(id),
            attempt = ret ? readAttempt(ret.orderId) : null;
          if (attempt?.paymentId === id) forgetAttempt(attempt);
        }
      } catch {
        if (live) setLoaded({ id, serial });
      }
    };
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [id, serial]);
  const matching = Boolean(id && loaded?.id === id && loaded.serial === serial);
  const receipt = matching ? loaded?.receipt : undefined;
  const stage = !id ? 'unverified' : matching ? receiptStage(receipt?.status) : 'checking';
  const activeAttempt = back ? readAttempt(back.orderId) : null;
  const [title, body] = copy[stage];
  const demo = receipt?.isTest || receipt?.provider?.startsWith('mock-');
  return (
    <main className="mx-auto max-w-lg px-4 py-12">
      <section
        aria-live="polite"
        className="overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-sm"
      >
        <header
          className={
            'px-6 py-8 ' + (stage === 'success' ? 'bg-emerald-950 text-white' : 'bg-slate-900 text-white')
          }
        >
          <p className="text-xs uppercase tracking-[.16em] text-white/70">Masa hesabı / İşlem durumu</p>
          <h1 className="mt-3 text-3xl font-semibold">
            {demo && stage === 'success' ? 'Deneme ödemesi tamamlandı' : title}
          </h1>
          <p className="mt-3 text-sm text-white/80">
            {demo && stage === 'success' ? 'Bu bir test işlemidir; karttan para çekilmedi.' : body}
          </p>
        </header>
        <div className="space-y-4 p-6">
          {receipt && (
            <dl className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
              <div className="flex justify-between">
                <dt>Adisyon payı</dt>
                <dd>{formatMoney(Number(receipt.amount))}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Bahşiş</dt>
                <dd>{formatMoney(Number(receipt.tipAmount))}</dd>
              </div>
              <div className="flex justify-between border-t pt-2 font-semibold">
                <dt>İşlem tutarı</dt>
                <dd>{formatMoney(Number(receipt.amount) + Number(receipt.tipAmount))}</dd>
              </div>
            </dl>
          )}
          {stage === 'pending' && activeAttempt?.paymentId === id && (
            <Link
              to="/checkout"
              state={{
                orderId: activeAttempt.input.orderId,
                tableId: activeAttempt.tableToken,
                splitType: activeAttempt.input.type,
              }}
              className="block rounded-xl border p-3 text-center font-semibold"
            >
              Aynı ödeme işlemine dön
            </Link>
          )}
          {id && (stage === 'pending' || stage === 'unverified') && (
            <button
              type="button"
              onClick={() => setSerial((n) => n + 1)}
              className="w-full rounded-xl border p-3 font-semibold"
            >
              Durumu yeniden kontrol et
            </button>
          )}
          <Link
            to={back ? '/table/' + encodeURIComponent(back.tableToken) : '/'}
            className="block rounded-xl bg-slate-950 p-3 text-center font-semibold text-white"
          >
            {back ? 'Masaya dön' : 'Başlangıca dön'}
          </Link>
        </div>
      </section>
    </main>
  );
}
