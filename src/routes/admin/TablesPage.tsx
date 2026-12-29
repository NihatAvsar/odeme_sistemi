import { useStaffIdentity } from '../../features/staff/StaffContext';
// src/routes/admin/TablesPage.tsx
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { TableQrCard } from '../../components/qr/TableQrCard';
import { createAdminTables, getAdminTables, updateAdminTableStatus, type AdminTableDto } from '../../api/admin';
import { ApiError } from '../../api/client';
import { useLiveStaffData } from '../../features/staff/useLiveStaffData';
import { downloadCanvasPng, getTableQrUrl } from '../../functions/qr';
import { adminButtonClass, adminCardClass, adminPageClass, adminSecondaryButtonClass, adminSectionClass, adminStatCardClass, getAdminSummaryToneClasses } from './admin-theme';
import { getTableStatusLabel, getTableStatusStyles } from './table-status';

const events = ['tables.created', 'table.updated', 'order.updated', 'order-request.created', 'order-request.updated', 'payment.updated'] as const;
const collator = new Intl.Collator('tr-TR', { numeric: true });
const disabledStyle = ' disabled:cursor-not-allowed disabled:opacity-50 disabled:transform-none';

export function TablesPage() {
  const staff=useStaffIdentity();
  const { data, issue, busy, updated, refresh } = useLiveStaffData(getAdminTables, events);
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const locked = useRef(false);
  const [createdTables, setCreatedTables] = useState<Array<{ id: string; code: string; name: string | null; qrToken: string }>>([]);
  const [count, setCount] = useState('1');
  const [startCode, setStartCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [visibleQrTableId, setVisibleQrTableId] = useState<string | null>(null);
  const [printTables, setPrintTables] = useState<AdminTableDto[]>([]);
  const [updatingTableId, setUpdatingTableId] = useState<string | null>(null);

  const actionDisabled = busy || data === null || Boolean(issue) || creating || updatingTableId !== null;

  const sortedTables = useMemo(() => {
    const order = { PENDING_APPROVAL: 0, OCCUPIED: 1, CLEANING: 2, RESERVED: 3, AVAILABLE: 4, DISABLED: 5 } as const;
    return [...(data ?? [])].sort((a, b) => {
      const aRank = order[a.status as keyof typeof order] ?? 99;
      const bRank = order[b.status as keyof typeof order] ?? 99;
      if (aRank !== bRank) return aRank - bRank;
      return collator.compare(a.code, b.code) || a.id.localeCompare(b.id);
    });
  }, [data]);

  const summary = useMemo(() => {
    const tables = data ?? [];
    const occupied = tables.filter((table) => table.status === 'OCCUPIED').length;
    const pending = tables.filter((table) => table.status === 'PENDING_APPROVAL').length;
    const cleaning = tables.filter((table) => table.status === 'CLEANING').length;
    const available = tables.filter((table) => table.status === 'AVAILABLE').length;
    const reserved = tables.filter((table) => table.status === 'RESERVED').length;

    return { total: tables.length, occupied, pending, cleaning, available, reserved };
  }, [data]);

  useEffect(() => {
    if (printTables.length === 0) return;

    const timeout = window.setTimeout(() => window.print(), 100);
    const afterPrint = () => setPrintTables([]);
    window.addEventListener('afterprint', afterPrint);

    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('afterprint', afterPrint);
    };
  }, [printTables]);

  const downloadQr = (table: AdminTableDto) => {
    const canvas = document.getElementById(`qr-download-${table.id}`) as HTMLCanvasElement | null;
    if (!canvas) return;
    downloadCanvasPng(canvas, `masa-${table.code}-qr.png`);
  };

  const reportFailure = (error: unknown) => {
    const detail = error instanceof ApiError ? error.message + ' ' : '';
    setActionError(detail + 'İşlem sonucu doğrulanamadı. Yeni işlem yapmadan önce güncel masa durumlarını kontrol edin.');
  };

  const updateTableStatus = async (table: AdminTableDto, status: 'AVAILABLE' | 'RESERVED') => {
    if (locked.current || actionDisabled) return;
    locked.current = true;
    setUpdatingTableId(table.id);
    setActionError('');
    setActionMessage('');
    try {
      await updateAdminTableStatus(table.id, status);
      setActionMessage('Masa ' + table.code + ': ' + (status === 'RESERVED' ? 'rezerve edildi.' : 'rezervasyon kaldırıldı.'));
    } catch (error) {
      reportFailure(error);
    } finally {
      refresh();
      setUpdatingTableId(null);
      locked.current = false;
    }
  };

  const createTables = async () => {
    if (locked.current || actionDisabled) return;
    setActionError('');
    setActionMessage('');
    setCreatedTables([]);
    const amount = Number(count);
    const start = startCode.trim() ? Number(startCode) : undefined;
    if (!Number.isInteger(amount) || amount < 1 || amount > 50 ||
        (start !== undefined && (!Number.isInteger(start) || start < 1 || start > 999999))) {
      setActionError('Masa sayısı 1–50, başlangıç kodu boş veya 1–999999 arasında bir tam sayı olmalıdır.');
      return;
    }
    locked.current = true;
    setCreating(true);
    try {
      const result = await createAdminTables({ count: amount, startCode: start, namePrefix: 'Masa', capacity: 4 });
      setCreatedTables(result.tables);
    } catch (error) {
      reportFailure(error);
    } finally {
      refresh();
      setCreating(false);
      locked.current = false;
    }
  };

  return (
    <main className={adminPageClass}>
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-brand-700">Admin / Masalar</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Restoran Masaları</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">Dolu masalar üstte, boş masalar altta; durumlar renk ile hızlıca ayrılır.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {staff.role==='OWNER' && <Link to="/admin/menu" className={adminSecondaryButtonClass}>Menü</Link>}
          <Link to="/admin/dashboard" className={adminSecondaryButtonClass}>Dashboard</Link>
          <button type="button" disabled={actionDisabled || sortedTables.length === 0} onClick={() => setPrintTables(sortedTables)} className={adminButtonClass}>
            Tüm QR Kodları Yazdır
          </button>
        </div>
      </div>

      <section className={adminSectionClass}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">{updated ? 'Son güncelleme: ' + updated.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' }) : 'Henüz masa listesi alınmadı'}{busy && ' · Yenileniyor…'}</p>
          <button type="button" disabled={busy || creating || updatingTableId !== null} onClick={refresh} className={adminSecondaryButtonClass + disabledStyle}>Listeyi yenile</button>
        </div>
        {issue && <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Masa listesi güncellenemedi. {data !== null ? 'Son alınan liste gösteriliyor; rezervasyon ve masa oluşturma kapalı.' : 'Masa durumları henüz doğrulanamadı.'} Bağlantınızı kontrol edip listeyi yenileyin.</p>}
        {actionError && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{actionError}</p>}
        {actionMessage && <p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{actionMessage}</p>}
        {data === null && busy && !issue && <p role="status" className="mt-3 text-sm text-slate-600">Masalar yükleniyor…</p>}
      </section>

      <div className="hidden">
        {sortedTables.map((table) => (
          <TableQrCard
            key={table.id}
            tableCode={table.code}
            tableName={table.name}
            url={getTableQrUrl(table.qrToken)}
            canvasId={`qr-download-${table.id}`}
          />
        ))}
      </div>

      <div className="qr-print-area hidden">
        {printTables.map((table) => (
          <TableQrCard key={table.id} tableCode={table.code} tableName={table.name} url={getTableQrUrl(table.qrToken)} />
        ))}
      </div>

      {data !== null && <section aria-label={issue || busy ? 'Son alınan masa özeti' : 'Masa özeti'} aria-busy={busy} className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
        <StatCard label="Toplam Masa" value={summary.total} tone="brand" />
        <StatCard label="Müşteri Var" value={summary.occupied} tone="sky" />
        <StatCard label="Bekleyen Sipariş" value={summary.pending} tone="amber" />
        <StatCard label="Temizleniyor" value={summary.cleaning} tone="violet" />
        <StatCard label="Müşteri Yok" value={summary.available} tone="rose" />
        <StatCard label="Rezerve" value={summary.reserved} tone="amber" />
      </section>}

      {staff.role==='OWNER' && <section className={adminSectionClass}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-sm text-slate-700">
            Masa sayısı
            <input type="number" min="1" max="50" disabled={creating} value={count} onChange={(e) => setCount(e.target.value)} className="mt-1 rounded-2xl border border-slate-200 bg-white/90 px-3 py-2.5 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200" />
          </label>
          <label className="flex flex-col text-sm text-slate-700">
            Başlangıç kodu
            <input type="number" min="1" max="999999" disabled={creating} value={startCode} onChange={(e) => setStartCode(e.target.value)} className="mt-1 rounded-2xl border border-slate-200 bg-white/90 px-3 py-2.5 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200" />
          </label>
          <button
            type="button"
            disabled={actionDisabled}
            onClick={() => void createTables()}
            className={adminButtonClass}
          >
            {creating ? 'Oluşturuluyor...' : 'Masaları Çoğalt'}
          </button>
        </div>
      </section>}

      {createdTables.length > 0 ? (
        <div className="rounded-3xl border border-emerald-200/70 bg-emerald-50/80 p-4 text-sm text-emerald-900 shadow-sm ring-1 ring-emerald-100/80 backdrop-blur-md">
          Oluşturulan masalar: {createdTables.map((table) => table.code).join(', ')}
        </div>
      ) : null}

      {data !== null && sortedTables.length === 0 && !busy && !issue && <p role="status" className="rounded-xl bg-white p-4 text-sm text-slate-600">Henüz masa yok.</p>}
      <div aria-label="Masa listesi" aria-busy={busy} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {sortedTables.map((table) => (
          <article key={table.id} aria-label={`Masa ${table.code}`} className={`${adminCardClass} ${getTableStatusStyles(table.status).card}`}>
            <Link to={`/admin/tables/${table.id}`} className="block">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium uppercase tracking-[0.16em] text-slate-500">Masa</p>
                  <p className="mt-1 text-2xl font-semibold">{table.code}</p>
                  <p className="mt-1 text-sm text-slate-600">{table.name ?? 'İsimsiz'}</p>
                </div>
                <span className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${getTableStatusStyles(table.status).badge}`}>
                  {getTableStatusLabel(table.status)}
                </span>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
                <span>Durum</span>
                <span>{table.status}</span>
              </div>
            </Link>
            <div className="mt-5 flex flex-wrap gap-2 text-sm">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(getTableQrUrl(table.qrToken));
                }}
                className={adminSecondaryButtonClass}
              >
                QR Adresi Kopyala
              </button>
              <button type="button" onClick={() => setVisibleQrTableId((current) => (current === table.id ? null : table.id))} className={adminSecondaryButtonClass}>
                QR Görüntüle
              </button>
              <button type="button" onClick={() => downloadQr(table)} className={adminSecondaryButtonClass}>
                QR İndir
              </button>
              <button type="button" onClick={() => setPrintTables([table])} className={adminSecondaryButtonClass}>
                QR Yazdır
              </button>
              <Link to={`/table/${table.qrToken}`} className={adminSecondaryButtonClass}>
                Müşteri Ekranı
              </Link>
              {table.status === 'AVAILABLE' ? (
                <button type="button" disabled={actionDisabled} onClick={() => void updateTableStatus(table, 'RESERVED')} className={adminSecondaryButtonClass + disabledStyle}>
                  {updatingTableId === table.id ? 'İşleniyor...' : 'Rezerve Et'}
                </button>
              ) : null}
              {table.status === 'RESERVED' ? (
                <button type="button" disabled={actionDisabled} onClick={() => void updateTableStatus(table, 'AVAILABLE')} className={adminSecondaryButtonClass + disabledStyle}>
                  {updatingTableId === table.id ? 'İşleniyor...' : 'Rezervasyonu Aç'}
                </button>
              ) : null}
            </div>
            {visibleQrTableId === table.id ? (
              <div className="mt-5">
                <TableQrCard tableCode={table.code} tableName={table.name} url={getTableQrUrl(table.qrToken)} />
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </main>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number; tone: 'brand' | 'sky' | 'violet' | 'rose' | 'amber' }) {
  const toneClasses = getAdminSummaryToneClasses(tone);

  return (
    <div className={`${adminStatCardClass} ${toneClasses.card}`}>
      <div className={`h-1 w-14 rounded-full ${toneClasses.accent}`} />
      <p className="mt-4 text-xs font-medium uppercase tracking-[0.18em] opacity-70">{label}</p>
      <p className={`mt-3 text-3xl font-semibold tracking-tight ${toneClasses.value}`}>{value}</p>
    </div>
  );
}
