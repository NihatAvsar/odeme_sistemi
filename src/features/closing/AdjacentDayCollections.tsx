import { useEffect, useRef, useState } from 'react';
import { loadClosing, type ClosingData } from '../../api/closing';
import { countedChannels, labels, money } from './closing-display';
import { localCheckTime } from './closing-evidence';

const button = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const prettyDay = (day: string) => day.split('-').reverse().join('.');
const tracked = [...countedChannels, 'unspecified'] as const;

/** Calendar days stay independent: never generate a combined operating-shift count. */
export function AdjacentDayCollections({ current, onChooseDay, disabled }: {
  current: ClosingData;
  onChooseDay: (day: string) => void;
  disabled: boolean;
}) {
  const previousDay = new Date(Date.parse(current.day + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const [open, setOpen] = useState(false);
  const [previous, setPrevious] = useState<ClosingData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  if (previousDay < '2017-01-01') return null;

  function close() {
    pending.current?.abort();
    pending.current = null;
    setOpen(false);
    setPrevious(null);
    setError('');
    setBusy(false);
  }
  async function load() {
    if (pending.current || disabled) return;
    const ac = new AbortController();
    pending.current = ac;
    setOpen(true);
    setBusy(true);
    setPrevious(null);
    setError('');
    try {
      const result = await loadClosing(previousDay, ac.signal);
      if (result.day !== previousDay || result.currency !== 'TRY' || result.timeZone !== current.timeZone)
        throw new Error('Önceki gün yanıtı beklenen raporla eşleşmedi.');
      if (!ac.signal.aborted) setPrevious(result);
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Önceki gün yüklenemedi.');
    } finally {
      if (!ac.signal.aborted) setBusy(false);
      if (pending.current === ac) pending.current = null;
    }
  }

  return <section aria-label="Gece yarısı kontrolü" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="max-w-xl">
        <h2 className="text-lg font-semibold">Gece yarısı kontrolü</h2>
        <p className="text-sm leading-6 text-slate-600">Vardiyanız gece yarısını geçtiyse, seçili günü önceki takvim günüyle yan yana inceleyin. Her gün Türkiye saatiyle 00.00–24.00 arasındadır.</p>
      </div>
      <button type="button" className={button} aria-expanded={open} aria-controls="adjacent-day-collections" disabled={disabled} onClick={() => open ? close() : void load()}>
        {open ? 'Önceki günü gizle' : 'Önceki günü karşılaştır'}
      </button>
    </div>
    {open && <div id="adjacent-day-collections" className="mt-3">
      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
        Bu iki ayrı takvim günü raporudur, vardiya veya banka mutabakatı değildir. Farklı tarihlerdeki tahsilatları tek günlük sayım olarak kaydetmeyin; POS raporunuz da aynı saat aralığını kapsamalı.
      </p>
      {busy && <p role="status" className="mt-3 text-sm">Önceki gün yükleniyor…</p>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-800">{error}</p>}
      {!busy && <button type="button" className={button+' mt-3'} disabled={disabled} onClick={() => void load()}>Önceki günü yenile</button>}
      {previous && <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {[previous, current].map(report => <article key={report.day} aria-label={prettyDay(report.day)+' tahsilatları'} className="min-w-0 rounded-xl border border-slate-200 p-4">
          <h3 className="font-semibold"><time dateTime={report.day}>{prettyDay(report.day)}</time> {report.day === current.day ? '(seçili gün)' : '(önceki gün)'}</h3>
          <p className="mt-1 text-xs text-slate-600">Rapor: <time dateTime={report.generatedAt}>{localCheckTime(report.generatedAt)} TSİ</time></p>
          <p className="my-3 text-lg font-semibold">Brüt: {money(report.recordedGrossCents)}</p>
          <dl className="space-y-2 text-sm">
            {tracked.map(channel => {
              const bucket = report.buckets.find(b => b.channel === channel);
              return <div className="flex flex-wrap justify-between gap-x-2" key={channel}>
                <dt>{labels[channel]}{bucket ? ' · '+bucket.count+' işlem' : ''}</dt>
                <dd className="font-medium">{bucket ? money(bucket.grossCents) : '—'}</dd>
              </div>;
            })}
          </dl>
          <p className="mt-3 text-xs text-slate-600">Test, doğrulanmamış ve TRY dışındaki kayıtlar brüt toplamda yoktur. Tarihler birbirinden bağımsız okunmuştur.</p>
          {report.day === previousDay && <button type="button" disabled={disabled} className={button+' mt-3'} onClick={() => onChooseDay(previousDay)}>Önceki günün sayımını aç</button>}
        </article>)}
      </div>}
    </div>}
  </section>;
}
