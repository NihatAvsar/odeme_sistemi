import { Link } from 'react-router-dom';
export function QrStart() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-5">
      <section className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <p className="text-xs font-bold uppercase tracking-widest text-brand-700">Masa hesabı</p>
        <h1 className="mt-3 text-3xl font-bold text-slate-950">Masadaki QR kodunu okutun</h1>
        <p className="mt-3 text-slate-600">
          Telefonunuzun kamerasıyla masanıza ait kodu tarayarak menüyü görün, sipariş verin ve hesabı
          paylaşın.
        </p>
        <Link
          to="/admin/dashboard"
          className="mt-6 inline-block rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white"
        >
          Personel girişi
        </Link>
      </section>
    </main>
  );
}
