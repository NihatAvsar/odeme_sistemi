import { useStaffIdentity } from '../../features/staff/StaffContext';
// src/routes/admin/PendingOrdersPage.tsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { approveOrderRequest, getPendingOrderRequests, rejectOrderRequest, type OrderRequestDto } from '../../api/order-requests';
import { getAdminSocket } from '../../lib/socket';
import { formatMoney } from '../../functions/currency';

export function PendingOrdersPage() {
  const staff=useStaffIdentity();
  const [requests, setRequests] = useState<OrderRequestDto[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = async () => {
    const data = await getPendingOrderRequests();
    setRequests(data);
    return data;
  };

  useEffect(() => {
    const socket = getAdminSocket();
    socket.connect();

    const onNewRequest = () => { void refresh(); };
    socket.on('order-request.created', onNewRequest);
    socket.on('order-request.updated', onNewRequest);

    void refresh();

    return () => {
      socket.off('order-request.created', onNewRequest);
      socket.off('order-request.updated', onNewRequest);
      socket.disconnect();
    };
  }, []);

  const decide = async (id: string, approve: boolean) => {
    if (busy) return;
    setBusy(id); setError('');
    try { if (approve) await approveOrderRequest(id); else await rejectOrderRequest(id); }
    catch (e) { setError(e instanceof Error ? e.message : 'İstek işlenemedi.'); }
    finally { try { await refresh(); } catch { setError('Liste yenilenemedi. Kararı tekrar vermeden önce sayfayı yenileyin.'); } setBusy(null); }
  };

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Bekleyen Siparişler</h1>
        <div className="flex gap-2">
          {staff.role==='OWNER' && <Link to="/admin/menu" className="rounded-xl border px-3 py-2 text-sm font-medium">Menü</Link>}
          <Link to="/admin/dashboard" className="rounded-xl border px-3 py-2 text-sm font-medium">Dashboard</Link>
        </div>
      </div>

      {error && <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      <div className="space-y-3">
        {requests.map((request) => (
          <article key={request.id} className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold">Masa {request.tableSession?.table?.code ?? '—'}</p>
                <p className="text-sm text-slate-500">{request.requestedBy || 'Misafir'} · Onay bekliyor</p>
              </div>
              <p className="text-sm text-slate-500">{new Date(request.createdAt).toLocaleString('tr-TR')}</p>
            </div>
            <ul className="mt-3 divide-y rounded-xl bg-slate-50 px-3 text-sm">
              {request.items.map((item,i) => <li key={i} className="flex justify-between gap-3 py-2"><span>{item.quantity} × {item.label ?? 'Menü ürünü'}</span>{item.unitPriceMinor !== undefined && <strong>{formatMoney(item.unitPriceMinor * item.quantity / 100)}</strong>}</li>)}
            </ul>
            {request.couponCode && <p className="mt-2 text-sm">Kupon: {request.couponCode}{request.items[0]?.basketDiscountMinor !== undefined && ' · İndirim: ' + formatMoney(request.items[0].basketDiscountMinor / 100)}</p>}
            {request.note && <p className="mt-2 text-sm"><strong>Not:</strong> {request.note}</p>}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={Boolean(busy)} onClick={() => void decide(request.id,true)}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white"
              >
                Onayla
              </button>
              <button
                type="button"
                disabled={Boolean(busy)} onClick={() => void decide(request.id,false)}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white"
              >
                Reddet
              </button>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}
