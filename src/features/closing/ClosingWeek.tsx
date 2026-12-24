import { useEffect, useRef, useState } from 'react';
import { fetchJSON } from '../../api/client';
import type { Countable } from '../../api/closing';
import { labels, money } from './closing-display';
import { localCheckTime } from './closing-evidence';

type Check = {
  createdAt: string;
  observed: null | {
    measured: Countable[];
    variances: { channel: Countable; differenceCents: number }[];
  };
  changedChannels: Countable[] | null;
};
type Week = { endDay: string; readAt: string; days: { day: string; check: Check | null }[] };
const prettyDay = (date: string) => date.split('-').reverse().join('.');
const action =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 disabled:opacity-50';

function CountSummary({ check }: { check: Check | null }) {
  if (!check) return <p className="text-sm text-slate-600">Kayıtlı sayım yok.</p>;
  const { observed, changedChannels } = check;
  const count = observed?.measured.length;
  return (
    <div className="mt-1 space-y-1 text-sm text-slate-700">
      <p>
        Son sayım: <time dateTime={check.createdAt}>{localCheckTime(check.createdAt)} TSİ</time>
      </p>
      {!observed ? (
        <p>Kayıtlı sayım tutarları okunamadı; eşleşme doğrulanmadı.</p>
      ) : (
        <>
          <p>
            <strong>{count}/3 kanal sayıldı</strong>
            {' · '}
            {!count
              ? 'Karşılaştırma yok.'
              : observed.variances.length
                ? 'Sayım anında fark vardı.'
                : count === 3
                  ? 'Sayım anında üç kanal eşleşti.'
                  : 'Yalnız sayılan kanallar eşleşti.'}
          </p>
          {observed.variances.length > 0 && (
            <ul className="flex flex-wrap gap-1" aria-label="Sayım anındaki kanal farkları">
              {observed.variances.map(({ channel, differenceCents }) => (
                <li key={channel} className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-950">
                  {labels[channel]}: {money(Math.abs(differenceCents))}{' '}
                  {differenceCents < 0 ? 'eksik' : 'fazla'}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {changedChannels === null ? (
        <p className="text-xs text-slate-600">Güncel kanal kayıtlarıyla karşılaştırılamadı.</p>
      ) : changedChannels.length ? (
        <p className="text-sm font-semibold text-amber-900">
          Son sayımdan sonra değişen kanallar: {changedChannels.map((c) => labels[c]).join(', ')}.
        </p>
      ) : (
        <p className="text-xs text-slate-600">Üç kanalın işlem adedi ve tutarları son sayımla aynı.</p>
      )}
    </div>
  );
}

/** Open deliberately: reading the ordinary daily closing page does not load a week's records. */
export function ClosingWeek({
  day,
  hasDraft,
  onChooseDay,
}: {
  day: string;
  hasDraft: boolean;
  onChooseDay: (day: string) => void;
}) {
  const [open, setOpen] = useState(false),
    [result, setResult] = useState<Week | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function close() {
    pending.current?.abort();
    pending.current = null;
    setOpen(false);
    setResult(null);
    setError('');
    setLoading(false);
  }
  async function load() {
    if (pending.current) return;
    const ac = new AbortController();
    pending.current = ac;
    setLoading(true);
    setOpen(true);
    setError('');
    setResult(null);
    try {
      const week = await fetchJSON<Week>(
        '/api/admin/reports/closing/week?' + new URLSearchParams({ endDay: day }),
        { signal: ac.signal },
      );
      if (!ac.signal.aborted) setResult(week);
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Hafta özeti yüklenemedi.');
    } finally {
      if (!ac.signal.aborted) setLoading(false);
      if (pending.current === ac) pending.current = null;
    }
  }
  return (
    <section
      aria-label="Haftalık sayım kontrolü"
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Haftalık sayım kontrolü</h2>
          <p className="text-sm leading-6 text-slate-600">
            Seçili gün ve önceki altı gün için eksik sayım ve kanal farklarını bulun.
          </p>
        </div>
        <button
          type="button"
          aria-controls="closing-week"
          aria-expanded={open}
          className={action}
          onClick={() => (open ? close() : void load())}
        >
          {open ? 'Hafta özetini kapat' : 'Hafta özetini aç'}
        </button>
      </div>
      {open && (
        <div id="closing-week" className="mt-3">
          {loading && (
            <p role="status" className="text-sm text-slate-700">
              Hafta özeti yükleniyor…
            </p>
          )}
          {error && (
            <p role="alert" className="mb-2 text-sm text-rose-800">
              {error}
            </p>
          )}
          {!loading && (
            <button className={action} type="button" onClick={() => void load()}>
              Hafta özetini yenile
            </button>
          )}
          {result && (
            <>
              <p className="mt-3 text-xs leading-5 text-slate-600">
                Son kontrol: <time dateTime={result.readAt}>{localCheckTime(result.readAt)} TSİ</time>.
                Bir günde birden çok sayım varsa yalnız en sonuncusu gösterilir. Farklar o sayım anına
                aittir; değişiklik uyarısı nakit, fiziksel POS ve çevrim içi kayıtların adedi, adisyon ve
                bahşişiyle karşılaştırılır. Sayım olmaması o gün tahsilat olmadığı anlamına gelmez.
              </p>
              {hasDraft && (
                <p className="mt-2 text-sm text-amber-900">
                  Ekranda bir sayım taslağı var. Başka bir güne geçmeden önce taslağı korumak isteyip istemediğiniz sorulur.
                </p>
              )}
              <ol className="mt-2 divide-y divide-slate-200">
                {result.days.map((entry) => (
                  <li key={entry.day} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">
                        <time dateTime={entry.day}>{prettyDay(entry.day)}</time>
                      </h3>
                      {entry.day === day ? (
                        <span className="text-xs text-slate-600">Seçili gün</span>
                      ) : (
                        <button
                          type="button"
                          className={action}
                          aria-label={prettyDay(entry.day) + ' gününü aç'}

                          onClick={() => onChooseDay(entry.day)}
                        >
                          Günü aç
                        </button>
                      )}
                    </div>
                    <CountSummary check={entry.check} />
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}
    </section>
  );
}
