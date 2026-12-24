import { useState, type FormEvent } from 'react';
import { saveOwnPassword } from '../../api/staff-directory';
import { adminButtonClass, adminPageClass, adminSectionClass } from './admin-theme';
import { useStaffIdentity } from '../../features/staff/StaffContext';
export function AccountPage() {
  const staff = useStaffIdentity();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const current = String(data.get('current')),
      next = String(data.get('next'));
    if (next !== String(data.get('confirm')) || current === next) {
      setError('Yeni parola mevcut paroladan farklı olmalı ve iki alanda aynı yazılmalı.');
      return;
    }
    if (!next.trim() || [...next].length < 12 || new TextEncoder().encode(next).length > 256) {
      setError('Yeni parola en az 12 karakter ve en fazla 256 UTF-8 baytı olmalı; sadece boşluk kullanmayın.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await saveOwnPassword(current, next);
      form.reset();
      window.dispatchEvent(new Event('staff-password-changed'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Parola değiştirilemedi.');
    } finally {
      setBusy(false);
    }
  }
  const input = 'mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3';
  return (
    <main className={adminPageClass}>
      <section className={adminSectionClass}>
        <p className="text-sm text-slate-600">
          {staff.restaurant.name} · {staff.username}
        </p>
        <h1 className="mt-1 text-2xl font-bold">Hesabım</h1>
        <h2 className="mt-5 font-semibold">Parolamı değiştir</h2>
        <p className="mt-1 max-w-prose text-sm text-slate-700">
          Yeni parola en az 12 karakter olmalı. Değişiklikten sonra bu cihaz dahil tüm oturumlar kapanır.
        </p>
        <form onSubmit={change} className="mt-4 grid max-w-md gap-3">
          <label>
            Mevcut parola
            <input
              required
              maxLength={256}
              name="current"
              type="password"
              autoComplete="current-password"
              className={input}
            />
          </label>
          <label>
            Yeni parola
            <input
              required
              minLength={12}
              maxLength={256}
              name="next"
              type="password"
              autoComplete="new-password"
              className={input}
            />
          </label>
          <label>
            Yeni parola (tekrar)
            <input
              required
              minLength={12}
              maxLength={256}
              name="confirm"
              type="password"
              autoComplete="new-password"
              className={input}
            />
          </label>
          {error && (
            <p role="alert" className="text-rose-800">
              {error}
            </p>
          )}
          <button disabled={busy} className={adminButtonClass}>
            {busy ? 'Değiştiriliyor…' : 'Parolayı değiştir ve çıkış yap'}
          </button>
        </form>
      </section>
    </main>
  );
}
