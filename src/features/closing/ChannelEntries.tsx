import { useEffect, useRef, useState } from 'react';
import { ApiError, fetchJSON } from '../../api/client';
import type { Bucket, Countable } from '../../api/closing';
import { labels, money } from './closing-display';

interface Entry {
  at: string;
  tableCode: string | null;
  principalCents: number;
  tipCents: number;
  grossCents: number;
}
interface Page {
  day: string;
  channel: Countable;
  count: number;
  grossCents: number;
  entries: Entry[];
  nextCursor: string | null;
}
const time = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const button =
  'w-fit rounded px-1 py-1 text-sm font-medium text-emerald-800 underline underline-offset-2 focus-visible:outline-2 disabled:text-slate-500';

/** A read-only drill-down into the current report, not a reconstruction of a historic count. */
export function ChannelEntries({
  day,
  channel,
  bucket,
}: {
  day: string;
  channel: Countable;
  bucket: Bucket;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const basis = [bucket.count, bucket.principalCents, bucket.tipCents].join(':');
  useEffect(() => () => pending.current?.abort(), []);
  function close() {
    pending.current?.abort();
    pending.current = null;
    setOpen(false);
    setPage(null);
    setError('');
    setLoading(false);
  }
  async function load(before?: string) {
    if (pending.current) return;
    const ac = new AbortController();
    pending.current = ac;
    setOpen(true);
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ day, channel });
      if (before) params.set('before', before);
      const data = await fetchJSON<Page>('/api/admin/reports/closing/entries?' + params, {
        signal: ac.signal,
        headers: { 'X-Closing-Basis': basis },
      });
      if (!ac.signal.aborted)
        setPage((previous) =>
          before && previous ? { ...data, entries: [...previous.entries, ...data.entries] } : data,
        );
    } catch (e) {
      if (!ac.signal.aborted) {
        if (e instanceof ApiError && e.status === 409) setPage(null);
        setError(e instanceof Error ? e.message : 'İşlem listesi açılamadı.');
      }
    } finally {
      if (!ac.signal.aborted) setLoading(false);
      if (pending.current === ac) pending.current = null;
    }
  }
  const id = 'ledger-' + channel;
  return (
    <div className="col-span-full">
      <button
        type="button"
        className={button}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? close() : void load())}
        aria-label={labels[channel] + (open ? ' işlem listesini kapat' : ' işlem listesini aç')}
      >
        {open ? 'İşlemleri gizle' : 'İşlemleri incele'}
      </button>
      {open && (
        <section
          id={id}
          aria-label={labels[channel] + ' işlemleri'}
          className="mt-2 rounded-xl bg-slate-50 p-3"
        >
          {loading && (
            <p role="status" className="text-sm text-slate-700">
              İşlemler yükleniyor…
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-rose-800">
              {error}
            </p>
          )}
          {page && (
            <>
              <p className="mb-2 text-sm font-medium">
                {page.entries.length}/{page.count} işlem gösteriliyor · Kanal toplamı{' '}
                {money(page.grossCents)}
              </p>
              {!page.entries.length ? (
                <p className="text-sm text-slate-600">Bu gün ve kanalda doğrulanmış kayıt yok.</p>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {page.entries.map((row, i) => (
                    <li
                      key={i}
                      className="grid gap-1 py-2 text-sm sm:grid-cols-[1fr_auto_auto_auto] sm:items-baseline sm:gap-3"
                    >
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <b>Masa: {row.tableCode ?? 'Belirtilmemiş'}</b>{' '}
                        <time dateTime={row.at} className="ml-1 text-xs text-slate-600">
                          {time.format(new Date(row.at))} TSİ
                        </time>
                      </div>
                      <span>Adisyon: {money(row.principalCents)}</span>
                      <span>Bahşiş: {money(row.tipCents)}</span>
                      <b>Brüt: {money(row.grossCents)}</b>
                    </li>
                  ))}
                </ul>
              )}
              {page.nextCursor && (
                <button
                  className={button}
                  type="button"
                  disabled={loading || !!error}
                  onClick={() => void load(page.nextCursor!)}
                >
                  Daha eski işlemleri göster
                </button>
              )}
            </>
          )}
          {error && (
            <p className="mt-2 text-xs text-slate-600">
              Üstteki Yenile düğmesiyle güncel raporu açabilirsiniz.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
