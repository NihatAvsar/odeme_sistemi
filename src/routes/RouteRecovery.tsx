import { Link, useLocation } from "react-router-dom";

/** Never echo an arbitrary route, raw exception, query token or provider callback parameters. */
export function RouteRecovery({ missing = false }: { missing?: boolean }) {
  const staff = useLocation().pathname.startsWith("/admin/");
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-5">
      <section
        aria-labelledby="recovery-title"
        className="w-full rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">
          Masada Ödeme
        </p>
        <h1
          id="recovery-title"
          className="mt-3 text-2xl font-bold text-slate-950"
        >
          {missing ? "Sayfa bulunamadı" : "Bu ekran açılamadı"}
        </h1>
        <p className="mt-3 text-base text-slate-700">
          {staff
            ? "Personel paneline dönerek güncel işlemi bulun."
            : "Menü veya adisyon için masanızdaki QR kodunu yeniden okutabilirsiniz."}
        </p>
        {!missing && (
          <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
            Bir ödemeyi onayladıysanız yeni bir işlem başlatmadan önce kasa
            personeliyle sonucunu kontrol edin.
          </p>
        )}
        <Link
          to={staff ? "/admin/dashboard" : "/"}
          className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-slate-900 px-4 py-2 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {staff ? "Personel paneline dön" : "Başlangıca dön"}
        </Link>
      </section>
    </main>
  );
}
