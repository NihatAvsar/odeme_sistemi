import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { approveOrderRequest, getPendingOrderRequests, rejectOrderRequest, type OrderRequestDto } from '../../api/order-requests';
import { ApiError } from '../../api/client';
import { useStaffIdentity } from '../../features/staff/StaffContext';
import { useLiveStaffData } from '../../features/staff/useLiveStaffData';
import { formatMoney } from '../../functions/currency';

const events = ['order-request.created', 'order-request.updated'] as const;
const time = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short',
});
const actionClass = 'min-h-11 rounded-xl px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50';

export function PendingOrdersPage() {
  const staff = useStaffIdentity();
  const { data, issue, busy, updated, refresh } = useLiveStaffData(getPendingOrderRequests, events);
  const [decision, setDecision] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const locked = useRef(false);
  const disabled = busy || Boolean(issue) || Boolean(decision);
  // API returns newest first. Work oldest pending request first; never mutate the returned snapshot.
  const requests = [...(data ?? [])].sort((a,b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));

  const decide = async (request: OrderRequestDto, approve: boolean) => {
    if (locked.current || disabled) return;
    locked.current = true;
    setDecision(request.id);
    setError('');
    setMessage('');
    const table = request.tableSession?.table?.code ?? '—';
    try {
      if (approve) await approveOrderRequest(request.id);
      else await rejectOrderRequest(request.id);
      setMessage('Masa ' + table + ': sipariş ' + (approve ? 'onaylandı.' : 'reddedildi.'));
    } catch (e) {
      // An interrupted response might have arrived after the server committed the decision.
      // Do not retry automatically: reload the authoritative pending list first.
      const detail = e instanceof ApiError ? e.message + ' ' : '';
      setError(detail + 'İşlem sonucu doğrulanamadı. Tekrar karar vermeden önce güncel listeyi kontrol edin.');
    } finally {
      refresh();
      setDecision(null);
      locked.current = false;
    }
  };

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4 rounded-3xl bg-slate-950 p-5 text-white md:p-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-amber-300">Servis · Sipariş onayı</p>
          <h1 className="mt-2 text-3xl font-semibold">Bekleyen Siparişler</h1>
          <p className="mt-2 text-sm text-slate-300">En eski istekler önce gösterilir.</p>
        </div>
        <div className="text-sm">
          <p className="text-slate-300">{updated ? 'Son güncelleme: ' + time.format(updated) : 'Henüz liste alınmadı'}</p>
          <button type="button" disabled={busy || Boolean(decision)} onClick={refresh} className="mt-2 min-h-11 rounded-lg border border-slate-500 px-4 py-2 disabled:opacity-50">
            {busy ? 'Yenileniyor…' : 'Listeyi yenile'}
          </button>
        </div>
      </header>
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {staff.role === 'OWNER' && <Link to="/admin/menu" className="rounded-xl border px-3 py-2 font-medium">Menü</Link>}
        <Link to="/admin/dashboard" className="rounded-xl border px-3 py-2 font-medium">Dashboard</Link>
      </div>
      {issue && <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
        Sipariş listesi güncellenemedi. {data ? 'Son alınan liste gösteriliyor; onay ve ret kapalı.' : 'Bekleyen siparişler henüz doğrulanamadı.'} Bağlantınızı kontrol edip listeyi yenileyin.
      </p>}
      {error && <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {message && <p role="status" className="mb-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
      {data === null && busy && !issue && <p role="status" className="rounded-xl bg-white p-4 text-sm text-slate-700">Siparişler yükleniyor…</p>}
      {data !== null && <section aria-label="Sipariş onay kuyruğu" aria-busy={busy}>
        <p className="mb-3 text-sm text-slate-600">{issue || busy ? 'Son alınan listede' : 'Onay bekleyen'} {requests.length} sipariş</p>
        {requests.length === 0 && !issue && !busy && <p role="status" className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">
          Onay bekleyen sipariş yok. Yeni istekler geldikçe liste yenilenir.
        </p>}
        <div className="space-y-3">
          {requests.map((request) => (
            <article key={request.id} className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-semibold">Masa {request.tableSession?.table?.code ?? '—'}</h2>
                  <p className="break-words text-sm text-slate-500">{request.requestedBy || 'Misafir'} · Onay bekliyor</p>
                </div>
                <time dateTime={request.createdAt} className="text-sm text-slate-500">{time.format(new Date(request.createdAt))}</time>
              </div>
              <ul className="mt-3 divide-y rounded-xl bg-slate-50 px-3 text-sm">
                {request.items.map((item,i) => <li key={i} className="flex justify-between gap-3 py-2"><span className="min-w-0 break-words">{item.quantity} × {item.label ?? 'Menü ürünü'}</span>{item.unitPriceMinor !== undefined && <strong className="shrink-0">{formatMoney(item.unitPriceMinor * item.quantity / 100)}</strong>}</li>)}
              </ul>
              {request.couponCode && <p className="mt-2 break-words text-sm">Kupon: {request.couponCode}{request.items[0]?.basketDiscountMinor !== undefined && ' · İndirim: ' + formatMoney(request.items[0].basketDiscountMinor / 100)}</p>}
              {request.note && <p className="mt-2 whitespace-pre-wrap break-words text-sm"><strong>Not:</strong> {request.note}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" disabled={disabled} onClick={() => void decide(request,true)} className={actionClass+' bg-emerald-600'}>
                  Onayla
                </button>
                <button type="button" disabled={disabled} onClick={() => void decide(request,false)} className={actionClass+' bg-rose-600'}>
                  Reddet
                </button>
                {decision === request.id && <span role="status" className="self-center text-sm text-slate-600">İşleniyor…</span>}
              </div>
            </article>
          ))}
        </div>
      </section>}
    </main>
  );
}
