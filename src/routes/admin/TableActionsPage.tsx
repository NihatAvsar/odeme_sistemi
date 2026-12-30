import { useStaffIdentity } from '../../features/staff/StaffContext';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAdminTableActions, updateAdminTableAction } from '../../api/admin-table-actions';
import type { TableActionDto, TableActionStatus, TableActionType } from '../../api/table-actions';
import { ApiError } from '../../api/client';
import { useLiveStaffData } from '../../features/staff/useLiveStaffData';

type Filter = TableActionStatus | 'ALL';
const filters = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'CANCELLED', 'ALL'] as const;
const events = ['table.action.created', 'table.action.updated'] as const;
// Keep each server-side filter: ALL is limited to 100 rows and cannot safely
// stand in for the open queue. Stable loaders avoid reconnecting on each render.
const loaders: Record<Filter, () => Promise<TableActionDto[]>> = {
  OPEN: () => getAdminTableActions('OPEN'),
  ACKNOWLEDGED: () => getAdminTableActions('ACKNOWLEDGED'),
  RESOLVED: () => getAdminTableActions('RESOLVED'),
  CANCELLED: () => getAdminTableActions('CANCELLED'),
  ALL: () => getAdminTableActions('ALL'),
};
const time = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short',
});

export function TableActionsPage() {
  const [status, setStatus] = useState<Filter>('OPEN');
  // Remount on filter changes so a slow response for another filter cannot
  // populate the active queue or make its buttons actionable.
  return <ActionQueue key={status} status={status} setStatus={setStatus} />;
}

function ActionQueue({ status, setStatus }: { status: Filter; setStatus: (next: Filter) => void }) {
  const staff = useStaffIdentity();
  const { data, issue, busy, updated, refresh } = useLiveStaffData(loaders[status], events);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const locked = useRef(false);
  const disabled = data === null || busy || Boolean(issue) || savingId !== null;
  // Active requests are served oldest first within the returned snapshot.
  // History retains newest-first ordering.
  const actions = [...(data ?? [])].sort((a, b) =>
    (status === 'OPEN' || status === 'ACKNOWLEDGED' ? 1 : -1) *
    (Date.parse(a.createdAt) - Date.parse(b.createdAt)) || a.id.localeCompare(b.id));

  const updateStatus = async (action: TableActionDto, nextStatus: TableActionStatus) => {
    if (locked.current || disabled || !data?.some(row => row.id === action.id && row.status === action.status)) return;
    locked.current = true;
    setSavingId(action.id);
    setError('');
    setMessage('');
    try {
      await updateAdminTableAction(action.id, nextStatus);
      setMessage('Masa ' + (action.table?.code ?? action.tableId) + ': ' + (nextStatus === 'ACKNOWLEDGED' ? 'istek görüldü.' : 'istek tamamlandı.'));
    } catch (err) {
      const detail = err instanceof ApiError ? err.message + ' ' : '';
      setError(detail + 'İşlem sonucu doğrulanamadı. Tekrar işlem yapmadan önce güncel listeyi kontrol edin.');
    } finally {
      // A lost response may follow a successful mutation. Read the server
      // again; never resend a mutation automatically.
      refresh();
      setSavingId(null);
      locked.current = false;
    }
  };

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Masa İstekleri</h1>
          <p className="text-sm text-slate-500">Garson çağırma, hesap isteme ve not aksiyonları. İsteği tamamlamak tahsilat yapmaz veya adisyonu kapatmaz.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/dashboard" className="rounded-xl border px-3 py-2 text-sm font-medium">Dashboard</Link>
          {staff.role!=='WAITER' && <Link to="/admin/reports" className="rounded-xl border px-3 py-2 text-sm font-medium">Raporlar</Link>}
        </div>
      </div>

      <section className="mb-4 flex flex-wrap gap-2">
        {filters.map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={status === entry}
            disabled={savingId !== null}
            onClick={() => { if (!locked.current) setStatus(entry); }}
            className={`rounded-xl px-3 py-2 text-sm font-medium disabled:opacity-50 ${status === entry ? 'bg-black text-white' : 'border bg-white text-slate-700'}`}
          >
            {statusLabel(entry)}
          </button>
        ))}
      </section>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <p>{updated ? 'Son güncelleme: ' + time.format(updated) : 'Henüz liste alınmadı'}{busy && ' · Yenileniyor…'}</p>
        <button type="button" disabled={busy || savingId !== null} onClick={refresh} className="rounded-xl border px-3 py-2 font-medium disabled:opacity-50">Listeyi yenile</button>
      </div>
      {issue && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Masa istekleri güncellenemedi. {data !== null ? 'Son alınan liste gösteriliyor; işlem yapılamaz.' : 'İstekler henüz doğrulanamadı.'} Bağlantınızı kontrol edip listeyi yenileyin.</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
      {data === null && busy && !issue && <p role="status" className="mb-4 text-sm text-slate-600">Masa istekleri yükleniyor…</p>}

      <section aria-label="Masa isteği listesi" aria-busy={busy} className="grid gap-3">
        {data !== null && actions.length === 0 && !busy && !issue && <p role="status" className="rounded-3xl bg-white p-6 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200">Bu filtrede masa isteği yok.</p>}
        {data !== null && actions.length === 100 && <p className="text-sm text-slate-600">Son 100 istek gösteriliyor. Daha eski kayıtlar bu listede bulunmayabilir.</p>}

        {actions.map((action) => (
          <article key={action.id} aria-label={`Masa ${action.table?.code ?? action.tableId} · ${actionLabel(action.type)}`} className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-medium ${actionBadge(action.type)}`}>{actionLabel(action.type)}</span>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">{statusLabel(action.status)}</span>
                </div>
                <h2 className="mt-3 text-lg font-semibold">Masa {action.table?.code ?? action.tableId}</h2>
                <p className="text-sm text-slate-500">{action.table?.name ?? 'İsimsiz masa'}</p>
                {action.message ? <p className="mt-3 break-words rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-700">{action.message}</p> : null}
                <p className="mt-3 text-xs text-slate-400">{time.format(new Date(action.createdAt))}</p>
              </div>

              <div className="flex flex-wrap gap-2">
                {action.status === 'OPEN' ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void updateStatus(action, 'ACKNOWLEDGED')}
                    className="rounded-xl border px-3 py-2 text-sm font-medium disabled:opacity-50"
                  >
                    Görüldü
                  </button>
                ) : null}
                {action.status !== 'RESOLVED' && action.status !== 'CANCELLED' ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void updateStatus(action, 'RESOLVED')}
                    className="rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {action.type === 'REQUEST_BILL' ? 'Hesap isteğini tamamla' : 'İsteği tamamla'}
                  </button>
                ) : null}
              </div>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}

function actionLabel(type: TableActionType) {
  switch (type) {
    case 'CALL_WAITER': return 'Garson Çağırma';
    case 'REQUEST_BILL': return 'Hesap İsteme';
    case 'SEND_NOTE': return 'Not';
    default: return type;
  }
}

function statusLabel(status: TableActionStatus | 'ALL') {
  switch (status) {
    case 'OPEN': return 'Açık';
    case 'ACKNOWLEDGED': return 'Görüldü';
    case 'RESOLVED': return 'Çözüldü';
    case 'CANCELLED': return 'İptal';
    case 'ALL': return 'Tümü';
    default: return status;
  }
}

function actionBadge(type: TableActionType) {
  switch (type) {
    case 'CALL_WAITER': return 'bg-amber-100 text-amber-800';
    case 'REQUEST_BILL': return 'bg-sky-100 text-sky-800';
    case 'SEND_NOTE': return 'bg-violet-100 text-violet-800';
    default: return 'bg-slate-100 text-slate-700';
  }
}
