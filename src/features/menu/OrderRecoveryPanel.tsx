import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getGuestOrderStatus } from '../../api/order-requests';
import { ApiError } from '../../api/client';
import { recoveryExpired, type OrderRecovery } from '../../functions/order-recovery';

const statuses = {
  PENDING_APPROVAL: 'Restoranın onayı bekleniyor.',
  APPROVED: 'Restoran siparişinizi onayladı.',
  REJECTED: 'Restoran siparişinizi reddetti.',
  CANCELLED: 'Sipariş iptal edildi.',
} as const;
type Props = {
  record: OrderRecovery;
  qr: string;
  activeSessionId: string;
  loading: boolean;
  onReload: () => void;
  onFound: (requestId: string, message: string) => void;
  onStaffConfirmed: () => void;
};

/** An uncertain order after reload can only be looked up. Do not reconstruct or resubmit a basket. */
export function OrderRecoveryPanel({
  record,
  qr,
  activeSessionId,
  loading,
  onReload,
  onFound,
  onStaffConfirmed,
}: Props) {
  const section = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [checked, setChecked] = useState(false);
  const [staffConfirmed, setStaffConfirmed] = useState(false);
  const wrongVisit = Boolean(activeSessionId) && activeSessionId !== record.tableSessionId;
  const expired = recoveryExpired(record);
  const canCheck = Boolean(activeSessionId) && !wrongVisit && !expired && !busy;
  useEffect(() => {
    section.current?.focus({ preventScroll: true });
  }, []);
  async function check() {
    if (!canCheck) return;
    setBusy(true);
    setMessage('');
    try {
      const status = await getGuestOrderStatus(record.requestKey);
      if (
        status.tableSessionId !== record.tableSessionId ||
        !status.id ||
        !Object.hasOwn(statuses, status.status)
      )
        throw new Error('Unknown status.');
      onFound(status.id, statuses[status.status]);
    } catch (error) {
      setMessage(
        error instanceof ApiError && error.status === 404
          ? 'Bu oturumda eşleşen kayıt henüz bulunamadı. Bu, isteğin ulaşmadığını kesinleştirmez.'
          : 'Önceki isteğin durumu doğrulanamadı. Bağlantınızı kontrol edip tekrar deneyebilirsiniz.',
      );
      setChecked(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      ref={section}
      aria-labelledby="order-recovery-title"
      tabIndex={-1}
      className="mb-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
    >
      <p className="text-xs font-semibold uppercase tracking-widest">Sipariş takibi</p>
      <h2 id="order-recovery-title" className="mt-1 text-lg font-semibold">
        Önceki siparişi kontrol edin
      </h2>
      <p className="mt-1 text-sm">
        Bu sekmede bir sipariş isteği başlatılmış, ancak sonucu kaydedilememiş. Durumu kontrol etmek yeni bir
        sipariş oluşturmaz.
      </p>
      {(expired || wrongVisit) && (
        <p role="status" className="mt-2 text-sm font-semibold">
          Önceki masa veya cihaz oturumu sona ermiş olabilir. Siparişi restoran ekibiyle teyit edin.
        </p>
      )}
      {!activeSessionId && !loading && (
        <button
          type="button"
          onClick={onReload}
          className="mt-2 min-h-11 rounded-xl border border-amber-300 bg-white px-3 text-sm font-semibold"
        >
          Masayı yeniden yükle
        </button>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!canCheck}
          onClick={() => void check()}
          className="min-h-11 rounded-xl bg-slate-950 px-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Kontrol ediliyor…' : 'Sipariş durumunu kontrol et'}
        </button>
        <Link
          to={'/table/' + encodeURIComponent(qr)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center rounded-xl border border-amber-300 bg-white px-3 text-sm font-semibold"
        >
          Adisyonu gör (yeni sekme)
        </Link>
      </div>
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
      {(checked || expired || wrongVisit || (!activeSessionId && !loading)) && (
        <div className="mt-3 border-t border-amber-300 pt-3">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={staffConfirmed}
              onChange={(e) => setStaffConfirmed(e.target.checked)}
            />{' '}
            Önceki siparişin durumunu restoran ekibiyle teyit ettim.
          </label>
          <button
            type="button"
            disabled={!staffConfirmed || busy}
            onClick={onStaffConfirmed}
            className="min-h-11 rounded-xl border border-amber-400 bg-white px-3 text-sm font-semibold disabled:opacity-50"
          >
            Yeni sepete geç
          </button>
        </div>
      )}
    </section>
  );
}
