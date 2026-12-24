import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { loadReviews, recheckReview, type ReviewEntry, type ReviewQueue, type ReviewRange, type ReviewReason } from '../../api/payment-review';

const timeZone = 'Europe/Istanbul';
const day = (date: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const readable = (v: string) => new Intl.DateTimeFormat('tr-TR', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(v));
const initialRange = (): ReviewRange => ({ from: day(new Date(Date.now() - 6 * 86_400_000)), to: day(new Date()) });
const money = (v: string, currency: string) => {
  const [whole, cents = '00'] = v.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + cents + ' ' + (currency === 'TRY' ? 'TL' : currency === 'OTHER' ? '(birim bilinmiyor)' : currency);
};
const envLabel = { TEST: 'Test', UNKNOWN: 'Ortamı bilinmiyor', RECORDED: 'Test dışı kayıt' };
const providers = { IYZICO: 'iyzico', LOCAL_DEMO: 'Yerel simülatör', OTHER: 'Diğer yöntem' };
const types: Record<string, string> = { FULL_BILL: 'Adisyon', ITEM_SPLIT: 'Kalem bazlı', AMOUNT_SPLIT: 'Tutar bazlı', TIP_ONLY: 'Sadece bahşiş' };
const age = (m: number) => m < 1 ? 'Az önce' : m < 60 ? m + ' dk.' : m < 1440 ? Math.floor(m / 60) + ' sa. ' + m % 60 + ' dk.' : Math.floor(m / 1440) + ' gün';
const reasons: Record<ReviewReason, [string, string]> = {
  INITIALIZATION_UNKNOWN: ['Form açılışı doğrulanmadı', 'Yeni ödeme başlatmayın. Yerel işlem numarasıyla sağlayıcı kaydını karşılaştırın.'],
  LOCAL_DEMO: ['Çevrimdışı deneme', 'Banka hareketi yoktur. Testi müşterinin ödeme ekranından tamamlayın.'],
  MANUAL_RECONCILIATION: ['Doğrulama bilgisi yetersiz', 'Özgün işlem kaydıyla karşılaştırın. Bu ekran işlemi değiştiremez.'],
  NO_RETRIEVABLE_REFERENCE: ['Sorgulanabilir form yok', 'Eksik veya desteklenmeyen sağlayıcı kaydı için yetkili kişiyle mutabakat yapın.'],
  SANDBOX_NOT_CONFIGURED: ['Test bağlantısı ayarlanmamış', 'Sunucu ayarları tamamlanınca tekrar sorgulanabilir. Yeni tahsilat başlatmayın.'],
  SANDBOX_RECHECK_AVAILABLE: ['Test sonucu bekleniyor', 'Var olan formun sonucunu iyzico test ortamından yeniden isteyebilirsiniz.'],
};
const button = 'min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const field = 'mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900';

export function PaymentReviewPage() {
  const [selected, setSelected] = useState(initialRange);
  const [range, setRange] = useState<ReviewRange>(selected);
  const [pages, setPages] = useState<(string | null)[]>([null]);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<ReviewQueue | null>(null);
  const [busy, setBusy] = useState(true), [working, setWorking] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const inFlight = useRef(false), focusResults = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null), resultMessage = useRef<HTMLParagraphElement>(null);
  const cursor = pages[pages.length - 1];
  useEffect(() => {
    const a = new AbortController();
    setBusy(true); setError(''); setData(null);
    loadReviews(range, cursor, a.signal).then(r => { if (!a.signal.aborted) setData(r); })
      .catch(e => { if (!a.signal.aborted) setError(e instanceof Error ? e.message : 'Ödemeler yüklenemedi.'); })
      .finally(() => { if (!a.signal.aborted) setBusy(false); });
    return () => a.abort();
  }, [range, cursor, version]);
  useEffect(() => {
    if (!busy && data && focusResults.current) { focusResults.current = false; heading.current?.focus({ preventScroll: true }); }
  }, [busy, data]);
  useEffect(() => { if (notice) resultMessage.current?.focus({ preventScroll: true }); }, [notice]);
  function show(next: ReviewRange) { focusResults.current = true; setRange(next); setPages([null]); setVersion(n => n + 1); setNotice(''); }
  function filter(e: FormEvent) {
    e.preventDefault();
    const span = Date.parse(selected.to) - Date.parse(selected.from);
    if (!Number.isFinite(span) || span < 0 || span > 30 * 86_400_000 || selected.to > day(new Date())) {
      setError('Bugünü geçmeyen, en fazla 31 günlük bir aralık seçin.'); return;
    }
    show({ ...selected });
  }
  async function check(p: ReviewEntry) {
    if (inFlight.current || p.reason !== 'SANDBOX_RECHECK_AVAILABLE') return;
    inFlight.current = true; setWorking(p.id); setError(''); setNotice('');
    try {
      const r = await recheckReview(p.id);
      setNotice(r.status === 'SUCCESS' ? 'Test sağlayıcısı başarılı sonucu doğruladı. Kayıt bekleyenlerden kaldırıldı.'
        : r.status === 'FAILED' ? 'Test sağlayıcısı başarısız sonucu doğruladı. Kayıt bekleyenlerden kaldırıldı.'
        : 'Kesin sonuç alınamadı. Aynı işlem beklemede; yeni tahsilat başlatmayın.');
      setPages([null]); setVersion(n => n + 1);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'İşlem sorgulanamadı. Durumu yenileyin.');
      setPages([null]); setVersion(n => n + 1);
    } finally { setWorking(''); inFlight.current = false; }
  }
  return <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 text-slate-950 md:px-8">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-wider text-brand-700">Kasa kontrolü</p>
        <h1 className="mt-1 text-3xl font-bold">Bekleyen ödemeler</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-700">Sonucu kesinleşmemiş ödeme girişimleri. Buradaki tutarlar ciro veya banka tahsilatı değildir.</p></div>
      <Link className={button} to="/admin/dashboard">Panele dön</Link>
    </header>
    <form onSubmit={filter} className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-[1fr_1fr_auto]">
      <label className="text-sm font-semibold">Başlangıç<input className={field} type="date" required min="2017-01-01" max={selected.to || day(new Date())} value={selected.from} onChange={e => setSelected({ ...selected, from: e.target.value })} /></label>
      <label className="text-sm font-semibold">Bitiş<input className={field} type="date" required min={selected.from || '2017-01-01'} max={day(new Date())} value={selected.to} onChange={e => setSelected({ ...selected, to: e.target.value })} /></label>
      <button className={button + ' self-end'} type="submit" disabled={!!working}>Listele</button>
      <p className="text-xs text-slate-600 sm:col-span-3">Türkiye saati · En fazla 31 günlük aralık · En eski kayıt önce</p>
    </form>
    {notice && <p ref={resultMessage} tabIndex={-1} role="status" className="rounded-xl bg-blue-50 p-4 text-sm text-blue-950">{notice}</p>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-900">{error} <button className="font-semibold underline" type="button" onClick={() => setVersion(n => n + 1)}>Yeniden yükle</button></p>}
    {busy && <p role="status">Bekleyen işlemler yükleniyor…</p>}
    {data && <><section aria-label="Seçili aralığın özeti" className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <h2 ref={heading} tabIndex={-1} className="text-lg font-bold">{data.count} bekleyen kayıt</h2>
      <p className="text-sm text-slate-700">Listelenen dönem: {data.from} / {data.to} (Türkiye saati).</p>
      {data.totals.length > 0 && <ul className="grid gap-2 sm:grid-cols-2">{data.totals.map((g, i) => <li key={i} className="rounded-xl border bg-white p-3">
        <span className="text-xs font-semibold text-slate-600">{envLabel[g.environment]} · {g.count} kayıt</span>
        <p className="font-bold tabular-nums">{money(g.total, g.currency)}</p></li>)}</ul>}
      <p className="text-xs leading-5 text-slate-600">Seçili dönemin açık kayıtları; varsa bahşiş dahildir. Liste zamanı: {readable(data.asOf)}. {data.sandboxConfigured ? 'Sandbox ayarları mevcut; bu bir bağlantı sağlık testi değildir.' : 'iyzico test bağlantısı yapılandırılmamış.'}</p>
      {data.olderOpenAt && <p className="text-sm"><strong>Daha eski açık kayıt da var.</strong>{' '}<button type="button" disabled={!!working} className="font-semibold text-brand-800 underline" onClick={() => { const d = day(new Date(data.olderOpenAt!)); const r = { from: d, to: d }; setSelected(r); show(r); }}>{day(new Date(data.olderOpenAt))} gününü göster</button></p>}
    </section>
    {data.entries.length === 0 ? <section className="rounded-xl border p-5"><h2 className="font-bold">Bu sayfada bekleyen kayıt yok</h2><p className="mt-1 text-sm text-slate-700">Bankada işlem olmadığı anlamına gelmez. Farklı tarihleri veya gün sonu kayıtlarını kontrol edebilirsiniz.</p></section>
      : <ol aria-label="Bekleyen işlem listesi" className="space-y-3">{data.entries.map(p => <li key={p.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="text-xs font-semibold text-slate-600">{envLabel[p.environment]} · {providers[p.provider]} · {types[p.type] ?? 'Ödeme'}</p>
            <h3 className="mt-1 break-words text-lg font-bold">Masa {p.tableCode || '—'}</h3></div>
          <p className="font-bold tabular-nums">{money(p.total, p.currency)}</p></div>
        <p className="mt-2 text-xs text-slate-600">Adisyon {money(p.principal, p.currency)} · Bahşiş {money(p.tip, p.currency)}</p>
        <p className="mt-1 text-xs text-slate-600">{readable(p.createdAt)} · {age(p.ageMinutes)} · İşlem: <code className="break-all select-all">{p.id}</code></p>
        <p className="mt-3 text-sm font-semibold text-amber-900">{reasons[p.reason][0]}</p>
        <p className="mt-1 text-sm text-slate-700">{reasons[p.reason][1]}</p>
        {p.reason === 'SANDBOX_RECHECK_AVAILABLE' && <button className={button + ' mt-3'} type="button" aria-label={'Masa ' + p.tableCode + ', ' + p.id + ' için test sonucunu sorgula'} disabled={!!working || busy} onClick={() => void check(p)}>{working === p.id ? 'Sorgulanıyor…' : 'Test sonucunu sorgula'}</button>}
      </li>)}</ol>}
    <nav aria-label="Bekleyen ödemelerde sayfalama" className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} disabled={pages.length < 2 || !!working} onClick={() => { focusResults.current = true; setPages(s => s.slice(0, -1)); }}>Önceki</button>
      <span aria-live="polite">Sayfa {pages.length}</span>
      <button type="button" className={button} disabled={!data.nextCursor || !!working} onClick={() => { if (data.nextCursor) { focusResults.current = true; setPages(s => [...s, data.nextCursor]); } }}>Sonraki</button>
      <button type="button" className={button} disabled={!!working} onClick={() => { focusResults.current = true; setPages([null]); setVersion(n => n + 1); }}>Yenile</button>
    </nav></>}
  </main>;
}
