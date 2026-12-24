import { StaffContext } from '../../features/staff/StaffContext';
import { type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import type { StaffRole } from '../../api/admin-auth';
import { useStaffAccess } from '../../features/staff/use-staff-access';
import { staffViewKey } from '../../features/staff/session-view';
const names: Record<StaffRole, string> = {
  OWNER: 'İşletme sahibi',
  CASHIER: 'Kasiyer',
  WAITER: 'Servis',
  KITCHEN: 'Mutfak',
};
const links: Array<[string, string, StaffRole[]]> = [
  ['/admin/dashboard', 'Genel bakış', ['OWNER', 'CASHIER', 'WAITER']],
  ['/admin/tables', 'Masalar', ['OWNER', 'CASHIER', 'WAITER']],
  ['/admin/pending-orders', 'Siparişler', ['OWNER', 'CASHIER', 'WAITER']],
  ['/admin/table-actions', 'Masa istekleri', ['OWNER', 'CASHIER', 'WAITER']],
  ['/admin/kitchen', 'Mutfak', ['OWNER', 'KITCHEN']],
  ['/admin/reports', 'Raporlar', ['OWNER', 'CASHIER']],
  ['/admin/payment-review', 'Bekleyen ödemeler', ['OWNER', 'CASHIER']],
  ['/admin/closing', 'Kasa kapanışı', ['OWNER', 'CASHIER']],
  ['/admin/menu', 'Menü', ['OWNER']],
  ['/admin/settings', 'Ayarlar', ['OWNER']],
  ['/admin/staff', 'Personel', ['OWNER']],
  ['/admin/account', 'Hesabım', ['OWNER', 'CASHIER', 'WAITER', 'KITCHEN']],
];
export function StaffGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { staff, checking, error, working, login, logout } = useStaffAccess();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void login(String(data.get('slug')), String(data.get('username')), String(data.get('password')));
  }
  if (checking)
    return (
      <main className="mx-auto max-w-lg px-6 py-20" role="status">
        Personel oturumu denetleniyor…
      </main>
    );
  if (!staff)
    return (
      <main className="mx-auto flex min-h-screen max-w-md items-center p-5">
        <section className="w-full rounded-3xl bg-white p-7 shadow-sm ring-1 ring-slate-200">
          <p className="text-xs font-bold uppercase tracking-widest text-brand-700">Restoran yönetimi</p>
          <h1 className="mt-2 text-3xl font-bold text-slate-950">Personel girişi</h1>
          <p className="mt-2 text-sm text-slate-600">
            Kendi restoranınız ve size tanımlanan görevlerle giriş yapın.
          </p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block text-sm font-medium">
              Restoran kodu
              <input
                name="slug"
                autoCapitalize="none"
                autoCorrect="off"
                required
                maxLength={120}
                autoComplete="organization"
                className="mt-1 block min-h-11 w-full rounded-xl border px-3"
                placeholder="ornek-restoran"
              />
            </label>
            <label className="block text-sm font-medium">
              Kullanıcı adı
              <input
                name="username"
                autoCapitalize="none"
                autoCorrect="off"
                required
                maxLength={64}
                autoComplete="username"
                className="mt-1 block min-h-11 w-full rounded-xl border px-3"
              />
            </label>
            <label className="block text-sm font-medium">
              Parola
              <input
                name="password"
                type="password"
                required
                maxLength={256}
                autoComplete="current-password"
                className="mt-1 block min-h-11 w-full rounded-xl border px-3"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
                {error}
              </p>
            )}
            <button
              disabled={working}
              className="w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white"
            >
              {working ? 'Denetleniyor…' : 'Giriş yap'}
            </button>
          </form>
          <Link to="/" className="mt-5 inline-block text-sm text-slate-600 underline">
            Müşteri ekranına dön
          </Link>
        </section>
      </main>
    );
  const available = links.filter((l) => l[2].includes(staff.role));
  const active = links.find((l) => location.pathname === l[0] || location.pathname.startsWith(l[0] + '/'));
  if (location.pathname === '/admin/dashboard' && staff.role === 'KITCHEN')
    return <Navigate to="/admin/kitchen" replace />;
  return (
    <StaffContext.Provider key={staffViewKey(staff)} value={staff}>
      <header className="border-b border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center justify-between gap-3">
            <p>
              <strong>{staff.restaurant.name}</strong>
              <span className="ml-2 text-sm text-slate-600">
                {staff.displayName} · {names[staff.role]}
              </span>
            </p>
            <button
              type="button"
              disabled={working}
              onClick={() => void logout()}
              className="rounded-lg border px-3 py-2 text-sm"
            >
              Çıkış yap
            </button>
          </div>
          <nav aria-label="Personel menüsü" className="mt-2 flex flex-wrap gap-3">
            {available.map((l) => (
              <Link
                key={l[0]}
                to={l[0]}
                aria-current={active?.[0] === l[0] ? 'page' : undefined}
                className="text-sm font-semibold text-brand-700 hover:underline"
              >
                {l[1]}
              </Link>
            ))}
          </nav>
          {error && <p role="alert">{error}</p>}
        </div>
      </header>
      {active && active[2].includes(staff.role) ? (
        children
      ) : (
        <main className="mx-auto max-w-lg p-8">
          <h1 className="text-2xl font-bold">Bu ekran rolünüze açık değil</h1>
          <Link className="mt-4 inline-block underline" to={available[0][0]}>
            Çalışma alanıma dön
          </Link>
        </main>
      )}
    </StaffContext.Provider>
  );
}
