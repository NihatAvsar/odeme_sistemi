import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { confirmPayment, initiatePayment, quotePayment, type PaymentQuote } from '../../api/payments';
import { formatMoney } from '../../functions/currency';
import {
  draftQuoteInput,
  forgetAttempt,
  hostedCheckoutUrl,
  readAttempt,
  saveAttempt,
  voluntaryTipMinor,
  type CheckoutDraft,
  type PaymentAttempt,
} from '../../functions/checkout';

function validQuote(q: PaymentQuote) {
  return (
    q.currency === 'TRY' &&
    [q.amountMinor, q.tipMinor, q.totalMinor].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    q.amountMinor > 0 &&
    q.totalMinor === q.amountMinor + q.tipMinor
  );
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Sunucuya ulaşılamadı.');

export function CheckoutPage() {
  const location = useLocation(),
    navigate = useNavigate();
  const draft = (location.state ?? null) as CheckoutDraft | null;
  const base = useMemo(() => draftQuoteInput(draft), [draft]);
  const [enabled, setEnabled] = useState(false),
    [percent, setPercent] = useState<number | null>(null),
    [custom, setCustom] = useState('');
  const [serial, setSerial] = useState(0),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(''),
    [quoteError, setQuoteError] = useState('');
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(() => readAttempt(draft?.orderId));
  const gate = useRef(false);
  const [priced, setPriced] = useState<{ fingerprint: string; q: PaymentQuote } | null>(null);
  const fingerprint = JSON.stringify([base, enabled, percent, custom, serial]);
  const quote = priced?.fingerprint === fingerprint ? priced.q : null;
  const mode = attempt?.input.checkoutMode ?? quote?.checkoutMode;
  const hasMode = mode === 'TEST' || mode === 'LIVE';
  const token = attempt?.tableToken ?? draft?.tableId;
  const tablePath = token ? '/table/' + encodeURIComponent(token) : '/';
  const receiptPath = (id: string) => '/checkout/success?paymentId=' + encodeURIComponent(id);
  useEffect(() => {
    let live = true;
    setQuoteError('');
    if (!base || attempt) return;
    const next = async () => {
      const principal = await quotePayment(base);
      if (!validQuote(principal)) throw new Error('Güncel adisyon tutarı doğrulanamadı.');
      const tip = voluntaryTipMinor(principal.amountMinor, enabled, percent, custom);
      if (tip === null)
        throw new Error('Bahşişi pozitif bir TL tutarı olarak, en fazla iki kuruş basamağıyla yazın.');
      const q = tip === 0 ? principal : await quotePayment({ ...base, tipAmount: tip / 100 });
      if (
        !validQuote(q) ||
        q.tipMinor !== tip ||
        q.amountMinor !== principal.amountMinor ||
        q.checkoutMode !== principal.checkoutMode
      )
        throw new Error('Adisyon güncellendi. Tutarı yeniden kontrol edin.');
      if (live) setPriced({ fingerprint, q });
    };
    const timer = window.setTimeout(() => {
      void next().catch((e) => {
        if (live) setQuoteError(errorText(e));
      });
    }, 140);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [base, attempt, percent, enabled, custom, fingerprint]);

  async function pay() {
    if (gate.current || !hasMode || (!attempt && (!base || !quote || !draft))) return;
    gate.current = true;
    setBusy(true);
    setError('');
    let current = attempt;
    try {
      if (!current) {
        current = {
          tableToken: draft!.tableId,
          input: {
            ...base!,
            checkoutMode: mode,
            amount: quote!.amountMinor / 100,
            tipAmount: quote!.tipMinor / 100,
            idempotencyKey: crypto.randomUUID(),
          },
        };
        saveAttempt(current);
        setAttempt(current);
      }
      const result = await initiatePayment(current.input);
      if (!result.payment?.id) throw new Error('Ödeme kaydı henüz doğrulanamadı.');
      current = { ...current, paymentId: result.payment.id };
      saveAttempt(current);
      setAttempt(current);
      if (result.payment.status === 'INITIATED' || result.payment.status === 'PENDING') {
        if (result.intent.redirectUrl) {
          const url = hostedCheckoutUrl(result.intent.redirectUrl);
          if (!url) throw new Error('Ödeme sayfasının adresi doğrulanamadı. Kasaya danışın.');
          window.location.assign(url);
          return;
        }
        if (result.payment.provider?.startsWith('mock-')) {
          // Even a transport error here is uncertain. Only the read-only receipt below decides what to show.
          try {
            await confirmPayment({ paymentId: result.payment.id });
          } catch {
            /* Read status independently. */
          }
        }
      }
      navigate(receiptPath(result.payment.id), { replace: true });
    } catch (e) {
      // These domain codes are returned BEFORE creating a reservation. Other errors may be ambiguous.
      const noIntent = [
        'PAYMENT_QUOTE_CHANGED',
        'PAYMENT_MODE_CHANGED',
        'PAYMENT_PROVIDER_UNAVAILABLE',
        'ITEMS_UNAVAILABLE',
        'ITEMS_NO_CHARGE',
        'ORDER_NOT_PAYABLE',
        'BALANCE_RESERVED',
        'AMOUNT_EXCEEDS_AVAILABLE',
      ];
      if (current && !current.paymentId && e instanceof ApiError && noIntent.includes(e.code ?? '')) {
        forgetAttempt(current);
        setAttempt(null);
        setSerial((n) => n + 1);
        setError(e.message + ' Yeni bir tahsilat başlatılmadı.');
      } else setError(errorText(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  const principal = quote?.amountMinor ?? (attempt ? Math.round(attempt.input.amount * 100) : null);
  const tip = quote?.tipMinor ?? (attempt ? Math.round((attempt.input.tipAmount ?? 0) * 100) : 0);
  const fmt = (minor: number | null) => (minor === null ? '…' : formatMoney(minor / 100));
  const chosenType = attempt?.input.type ?? draft?.splitType;
  const chosenCount = attempt ? attempt.input.payerCount : draft?.payerCount;
  const title =
    chosenType === 'ITEM_SPLIT'
      ? 'Seçtiğiniz ürünler'
      : chosenCount
        ? chosenCount + ' kişilik bölüşümde payınız'
        : chosenType === 'AMOUNT_SPLIT'
          ? 'Belirlediğiniz tutar'
          : 'Masa hesabı';
  return (
    <main className="mx-auto max-w-xl p-4 pb-10 md:pt-10">
      <Link to={tablePath} className="text-sm font-medium text-slate-600 underline">
        Adisyona dön
      </Link>
      <section className="mt-4 overflow-hidden rounded-[2rem] border border-slate-200 bg-white shadow-sm">
        <header className="bg-slate-950 px-6 py-7 text-white">
          <p className="text-xs font-semibold uppercase tracking-[.18em] text-orange-300">
            {draft?.tableLabel || 'Masa hesabı'} / Ödeme
          </p>
          <h1 className="mt-3 text-3xl font-semibold">Ödeme özeti</h1>
          <p className="mt-2 text-sm text-slate-300">
            Onaylamadan önce payınızı ve varsa bahşişi kontrol edin.
          </p>
        </header>
        <div className="space-y-5 p-6">
          {!base && !attempt ? (
            <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm">
              Ödeme seçimi bulunamadı. Masadaki QR kodu tarayıp adisyondan devam edin.
            </p>
          ) : (
            <>
              {(quote || attempt) && (
                <aside
                  role="status"
                  className={
                    'rounded-xl border p-4 text-sm ' +
                    (mode === 'TEST'
                      ? 'border-amber-200 bg-amber-50 text-amber-950'
                      : 'border-slate-200 bg-slate-50 text-slate-800')
                  }
                >
                  <strong className="block">
                    {mode === 'TEST'
                      ? 'Deneme ödemesi'
                      : mode === 'LIVE'
                        ? 'Gerçek çevrim içi ödeme'
                        : mode === 'DISABLED'
                          ? 'Çevrim içi ödeme kapalı'
                          : 'Ödeme modu doğrulanamadı'}
                  </strong>
                  {mode === 'TEST'
                    ? 'Karttan para çekilmez. Bu işlem yalnızca test kaydı oluşturur.'
                    : mode === 'LIVE'
                      ? 'Onay verirseniz bu tutar gerçek ödeme olarak işlenir.'
                      : 'Buradan tahsilat başlatılamaz. Kasada ödeme yapabilirsiniz.'}
                </aside>
              )}
              <div className="flex justify-between gap-3">
                <span>{title}</span>
                <strong>{fmt(principal)}</strong>
              </div>
              {attempt ? (
                <div role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
                  Bu sekmede bir ödeme denemesi var. Yeniden denediğinizde yeni ödeme açılmaz; aynı işlemin
                  durumu kontrol edilir.
                </div>
              ) : (
                <fieldset className="rounded-2xl border border-slate-200 p-4">
                  <legend className="px-1 text-sm font-semibold">İsteğe bağlı bahşiş</legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => {
                        setEnabled(e.target.checked);
                        setPercent(null);
                        setCustom('');
                      }}
                    />{' '}
                    Bahşiş ekle
                  </label>
                  {enabled && (
                    <div className="mt-4">
                      <div className="grid grid-cols-3 gap-2">
                        {[5, 10, 15].map((n) => (
                          <button
                            key={n}
                            type="button"
                            aria-pressed={percent === n && !custom}
                            className={
                              'rounded-xl border py-2 font-medium ' +
                              (percent === n && !custom ? 'bg-slate-900 text-white' : '')
                            }
                            onClick={() => {
                              setPercent(n);
                              setCustom('');
                            }}
                          >
                            %{n}
                          </button>
                        ))}
                      </div>
                      <label className="mt-3 block text-sm">
                        Veya tutar (TL)
                        <input
                          inputMode="decimal"
                          placeholder="0,00"
                          value={custom}
                          onChange={(e) => {
                            setCustom(e.target.value);
                            setPercent(null);
                          }}
                          className="mt-1 block w-full rounded-xl border p-3"
                        />
                      </label>
                    </div>
                  )}
                </fieldset>
              )}
              <div className="space-y-2 rounded-2xl bg-slate-50 p-4">
                <div className="flex justify-between text-sm">
                  <span>Bahşiş</span>
                  <span>{fmt(tip)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-3 text-lg font-semibold">
                  <span>Ödenecek toplam</span>
                  <span>{fmt(principal === null ? null : principal + tip)}</span>
                </div>
              </div>
              {quoteError && !attempt && (
                <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">
                  {quoteError}{' '}
                  <button type="button" onClick={() => setSerial((n) => n + 1)} className="underline">
                    Tutarı yenile
                  </button>
                </p>
              )}
              {error && (
                <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
                  {error}
                </p>
              )}
              {attempt?.paymentId && (
                <Link className="block text-sm font-semibold underline" to={receiptPath(attempt.paymentId)}>
                  Tahsilat yapmadan mevcut durumu görüntüle
                </Link>
              )}
              <button
                type="button"
                onClick={() => void pay()}
                disabled={busy || !hasMode || (!attempt && !quote)}
                className="min-h-12 w-full rounded-xl bg-slate-950 p-3 font-semibold text-white disabled:opacity-50"
              >
                {busy
                  ? 'İşlem kontrol ediliyor…'
                  : (quote || attempt) && !hasMode
                    ? 'Çevrim içi tahsilat yapılamıyor'
                    : attempt
                      ? 'Aynı işleme devam et'
                      : quote
                        ? fmt(quote.totalMinor) + ' ödemeyi onayla'
                        : 'Güncel tutar bekleniyor'}
              </button>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
