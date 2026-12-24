import { useEffect, useRef, useState } from 'react';
import { loadOlderChecks, type CheckPage, type SavedCheck } from '../../api/closing';
import { downloadCsv, labels, money } from './closing-display';
import { countOutcome, describeCoverage, localCheckTime, savedCheckCsv } from './closing-evidence';

const action =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 disabled:opacity-50';

function SavedObservation({ check, revision }: { check: SavedCheck; revision: string }) {
  const rows = check.observation.differences;
  const coverage = describeCoverage(rows);
  const filename = 'sayim-' + check.businessDay + '-' + check.id + '.csv';

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            {check.recordedByName}{' '}
            <span className="font-normal text-slate-500">
              · <time dateTime={check.createdAt}>{localCheckTime(check.createdAt)} TSİ</time>
            </span>
          </p>
          <p className="mt-1 text-sm text-slate-700">
            {coverage.measured}/{coverage.total} kanal sayıldı ·{' '}
            <strong className={coverage.unmatched ? 'text-amber-900' : 'text-slate-700'}>
              {coverage.status}
            </strong>
          </p>
        </div>
        <button
          type="button"
          className={action}
          onClick={() => downloadCsv(savedCheckCsv(check), filename)}
          aria-label={
            'Kayıtlı sayım dökümünü indir: ' + check.recordedByName + ', ' + localCheckTime(check.createdAt)
          }
        >
          Sayım dökümünü indir
        </button>
      </div>
      {check.observation.note && (
        <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">
          {check.observation.note}
        </p>
      )}
      {check.snapshot.revision !== revision && (
        <p className="mt-2 text-sm text-amber-900">
          Bu sayımdan sonra rapor değişti. Dökümde kayıt anındaki tutarlar korunur.
        </p>
      )}
      <details className="mt-2">
        <summary className="w-fit cursor-pointer rounded py-1 text-sm font-medium text-slate-700 focus-visible:outline-2">
          Kanal ayrıntıları
        </summary>
        <ul className="mt-2 divide-y rounded-xl border border-slate-200 px-3">
          {rows.map((line) => (
            <li key={line.channel} className="py-2">
              <p className="text-sm font-semibold">
                {labels[line.channel]} · {countOutcome(line)}
              </p>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-slate-700 sm:flex sm:flex-wrap sm:gap-x-2">
                <dt>Kayıt:</dt>
                <dd className="sm:mr-3">{money(line.recordedCents)}</dd>
                <dt>Sayım:</dt>
                <dd className="sm:mr-3">
                  {line.observedCents === null ? 'Ölçülmedi' : money(line.observedCents)}
                </dd>
                <dt>Fark:</dt>
                <dd>
                  {line.differenceCents === null
                    ? 'Hesaplanmadı'
                    : (line.differenceCents > 0 ? '+' : '') + money(line.differenceCents)}
                </dd>
              </dl>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

export function ClosingHistory({
  day,
  revision,
  initial,
}: {
  day: string;
  revision: string;
  initial: CheckPage;
}) {
  const [rows, setRows] = useState(initial.checks);
  const [cursor, setCursor] = useState(initial.nextCheckCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function older() {
    if (!cursor || pending.current) return;
    const ac = new AbortController();
    pending.current = ac;
    setLoading(true);
    setError('');
    try {
      const page = await loadOlderChecks(day, cursor, ac.signal);
      if (!ac.signal.aborted) {
        setRows((prev) => [...prev, ...page.checks]);
        setCursor(page.nextCheckCursor);
      }
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Eski sayımlar yüklenemedi.');
    } finally {
      if (!ac.signal.aborted) setLoading(false);
      pending.current = null;
    }
  }

  return (
    <section
      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      aria-labelledby="saved-counts"
    >
      <h2 id="saved-counts" className="text-lg font-semibold">
        Kayıtlı sayımlar
      </h2>
      <p className="text-sm leading-6 text-slate-600">
        Her sayım ayrı saklanır. Döküm, o andaki kasa kaydını, saydığınız tutarı ve aradaki farkı gösterir.
      </p>
      {!rows.length ? (
        <p className="mt-3 text-sm text-slate-500">Bu gün için henüz sayım yok.</p>
      ) : (
        <ol className="mt-3 divide-y">
          {rows.map((check) => (
            <SavedObservation key={check.id} check={check} revision={revision} />
          ))}
        </ol>
      )}
      {error && (
        <p role="alert" className="mb-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      {cursor && (
        <button type="button" onClick={() => void older()} disabled={loading} className={action}>
          {loading ? 'Yükleniyor…' : 'Daha eski sayımları göster'}
        </button>
      )}
    </section>
  );
}
