import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getReportOverview, type ReportOverviewDto, type ReportRange } from '../../api/admin-reports';
import { downloadCsv, todayInTurkey } from '../../features/closing/closing-display';
import { reportCsv, type ReportSection } from '../../features/reports/report-csv';
import { formatMoney } from '../../functions/currency';

type Preset = 'today' | 'yesterday' | '7days' | '30days' | 'custom';
const presets: [Preset, string][] = [
  ['today', 'Bugün'],
  ['yesterday', 'Dün'],
  ['7days', 'Son 7 Gün'],
  ['30days', 'Son 30 Gün'],
  ['custom', 'Özel Aralık'],
];
function rangeFor(preset: Preset): ReportRange {
  const today = todayInTurkey();
  const shift = (n: number) =>
    new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000 * n).toISOString().slice(0, 10);
  return {
    from: shift(preset === 'yesterday' ? -1 : preset === '7days' ? -6 : preset === '30days' ? -29 : 0),
    to: shift(preset === 'yesterday' ? -1 : 0),
  };
}
const prettyDay = (d: string) => d.split('-').reverse().join('.');
const sameRange = (a: ReportRange, b: ReportRange) => a.from === b.from && a.to === b.to;

function validRange(r: ReportRange) {
  if (!r.from || !r.to || r.from > r.to || r.from < '2017-01-01' || r.to > todayInTurkey()) return false;
  const first = Date.parse(r.from + 'T00:00:00Z'),
    last = Date.parse(r.to + 'T00:00:00Z');
  return Number.isFinite(first) && Number.isFinite(last) && last - first <= 92 * 86_400_000;
}
type ReportState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: ReportOverviewDto; range: ReportRange }
  | { kind: 'failed'; message: string };

export function ReportsPage() {
  const [requested, setRequested] = useState<ReportRange>(() => rangeFor('today'));
  const [draft, setDraft] = useState<ReportRange>(requested);
  const [preset, setPreset] = useState<Preset>('today');
  const [state, setState] = useState<ReportState>({ kind: 'loading' });
  const [inputError, setInputError] = useState('');
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    const ac = new AbortController();
    setState({ kind: 'loading' });
    setExportError('');
    void getReportOverview(requested, ac.signal)
      .then((data) => {
        if (!ac.signal.aborted) setState({ kind: 'ready', data, range: requested });
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted)
          setState({ kind: 'failed', message: e instanceof Error ? e.message : 'Rapor yüklenemedi.' });
      });
    return () => ac.abort();
  }, [requested]);

  function apply(range: ReportRange) {
    if (!validRange(range)) {
      setInputError(
        '2017’den bugüne, geçerli bir başlangıç ve bitiş seçin. Bir rapor en fazla 93 gün olabilir.',
      );
      return;
    }
    setInputError('');
    setRequested({ ...range });
  }
  function choose(p: Preset) {
    setPreset(p);
    setInputError('');
    if (p === 'custom') return;
    const range = rangeFor(p);
    setDraft(range);
    apply(range);
  }
  function change(field: 'from' | 'to', value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setPreset('custom');
    setInputError('');
  }
  function download(section: ReportSection) {
    if (state.kind !== 'ready') return;
    try {
      const file = reportCsv(state.data, state.range, section);
      downloadCsv(file.csv, file.filename);
      setExportError('');
    } catch {
      setExportError('Rapor dışa aktarılamadı. Raporu yenileyip tekrar deneyin.');
    }
  }
  return (
    <main className="mx-auto max-w-7xl p-4 md:p-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Raporlar</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Türkiye saatiyle takvim günlerine (00.00–24.00) göre kaydedilen TL tahsilatları. Deneme ödemeleri, iade durumundaki ödemeler ve
            kaynağı doğrulanmamış kayıtlar toplam dışıdır.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/admin/closing"
            className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-medium text-white"
          >
            Gün sonu kontrolü
          </Link>
          <Link to="/admin/dashboard" className="rounded-xl border px-3 py-2 text-sm font-medium">
            Genel bakış
          </Link>
          <Link to="/admin/table-actions" className="rounded-xl border px-3 py-2 text-sm font-medium">
            Masa istekleri
          </Link>
        </div>
      </header>
      <section
        className="mb-5 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200"
        aria-label="Rapor dönemi seçimi"
      >
        <div className="flex flex-wrap gap-2">
          {presets.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => choose(key)}
              aria-pressed={preset === key}
              className={
                'rounded-xl px-3 py-2 text-sm font-medium ' +
                (preset === key ? 'bg-slate-900 text-white' : 'border bg-white text-slate-700')
              }
            >
              {label}
            </button>
          ))}
        </div>
        <form
          noValidate
          className="mt-4 grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <label className="grid gap-1 text-sm text-slate-700">
            Başlangıç tarihi
            <input
              type="date"
              value={draft.from}
              min="2017-01-01"
              max={todayInTurkey()}
              onChange={(e) => change('from', e.target.value)}
              className="min-w-0 rounded-xl border px-3 py-2"
            />
          </label>
          <label className="grid gap-1 text-sm text-slate-700">
            Bitiş tarihi
            <input
              type="date"
              value={draft.to}
              min={draft.from || '2017-01-01'}
              max={todayInTurkey()}
              onChange={(e) => change('to', e.target.value)}
              className="min-w-0 rounded-xl border px-3 py-2"
            />
          </label>
          <button className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white">
            Raporu getir
          </button>
        </form>
        {inputError && (
          <p role="alert" className="mt-3 text-sm text-rose-800">
            {inputError}
          </p>
        )}
      </section>
      {state.kind === 'loading' && (
        <p role="status" className="text-sm text-slate-600">
          Rapor yükleniyor…
        </p>
      )}
      {state.kind === 'failed' && (
        <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
          {state.message}
        </p>
      )}
      {state.kind === 'ready' && (
        <section aria-label="Getirilen rapor">
          <div className="mb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                Gösterilen dönem: {prettyDay(state.range.from)}
                {state.range.to !== state.range.from ? ' – ' + prettyDay(state.range.to) : ''}
              </h2>
              <ExportButton title="Rapor özeti" onClick={() => download('summary')} />
            </div>
            <p className="mt-1 text-sm text-slate-600">
              CSV dosyaları gösterilen dönemi içerir; Excel’de açılabilir.
            </p>
            {exportError && <p role="alert" className="mt-2 text-sm text-rose-800">{exportError}</p>}
            {!sameRange(draft, state.range) && (
              <p role="status" className="text-sm text-amber-900">
                Tarih alanları değişti. Yeni dönemi görmek için Raporu getir’e basın.
              </p>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Stat
              label="Adisyon tahsilatı (bahşiş hariç)"
              value={formatMoney(state.data.summary.totalRevenue)}
            />
            <Stat label="Gönüllü bahşiş" value={formatMoney(state.data.summary.tipTotal)} />
            <Stat label="Ödeme sayısı" value={String(state.data.summary.paymentCount)} />
            <Stat label="Ödeme alan adisyon başına" value={formatMoney(state.data.summary.averageCheck)} />
            <Stat
              label="Kapanan adisyonların indirimi"
              value={formatMoney(state.data.summary.discountTotal)}
            />
            <Stat
              label="Kapanan adisyonlarda geçmiş servis bedeli"
              value={formatMoney(state.data.summary.serviceFeeTotal)}
            />
          </div>
          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <ReportTable
              title="Günlük tahsilat"
              onExport={() => download('days')}
              columns={['Gün', 'Ödeme', 'Adisyon tahsilatı', 'Bahşiş']}
              rows={state.data.days.map((r) => ({
                key: r.date,
                values: [
                  prettyDay(r.date),
                  String(r.paymentCount),
                  formatMoney(r.totalRevenue),
                  formatMoney(r.tipTotal),
                ],
              }))}
            />
            <ReportTable
              title="Ödeme türleri"
              onExport={() => download('methods')}
              columns={['Yöntem', 'Ödeme', 'Adisyona uygulanan']}
              rows={state.data.methods.map((r) => ({
                key: r.provider + ':' + r.type,
                values: [r.label, String(r.count), formatMoney(r.total)],
              }))}
            />
            <ReportTable
              title="Kapanan adisyonların ürünleri"
              onExport={() => download('products')}
              columns={['Ürün', 'Adet', 'İndirim öncesi tutar']}
              rows={state.data.products.map((r) => ({
                key: JSON.stringify([r.menuItemId, r.name]),
                values: [r.name, String(r.quantity), formatMoney(r.revenue)],
              }))}
            />
            <ReportTable
              title="Masa performansı"
              onExport={() => download('tables')}
              columns={['Masa', 'Ödeme alınan ziyaret', 'Adisyon tahsilatı', 'Ziyaret başına']}
              rows={state.data.tables.map((r) => ({
                key: r.tableId,
                values: [
                  'Masa ' + r.tableCode + (r.tableName ? ' · ' + r.tableName : ''),
                  String(r.sessionCount),
                  formatMoney(r.revenue),
                  formatMoney(r.averageCheck),
                ],
              }))}
            />
          </div>
        </section>
      )}
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <p className="text-xs uppercase tracking-wide text-slate-600">{label}</p>
      <p className="mt-2 text-xl font-semibold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}

function ExportButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={title + ' CSV indir'}
      className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
    >
      CSV indir
    </button>
  );
}

function ReportTable({
  title,
  columns,
  rows,
  onExport,
}: {
  title: string;
  onExport: () => void;
  columns: string[];
  rows: { key: string; values: string[] }[];
}) {
  return (
    <section className="min-w-0 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{title}</h3>
        <ExportButton title={title} onClick={onExport} />
      </div>
      {!rows.length ? (
        <p className="mt-3 text-sm text-slate-600">Bu dönemde kayıt yok.</p>
      ) : (
        <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label={title + ' tablosu'}>
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <th
                    key={c}
                    scope="col"
                    className={
                      'border-b border-slate-200 px-2 py-2 text-xs text-slate-600 ' +
                      (i === 0 ? '' : 'text-right')
                    }
                  >
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-slate-100 last:border-0">
                  <th scope="row" className="break-words px-2 py-2 font-medium">
                    {r.values[0]}
                  </th>
                  {r.values.slice(1).map((v, i) => (
                    <td key={i} className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
