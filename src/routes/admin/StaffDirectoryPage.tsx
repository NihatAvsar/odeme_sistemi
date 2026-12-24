import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  addPerson,
  changePerson,
  listPeople,
  roleNames,
  teamRoles,
  type DirectoryStatus,
  type RosterPerson,
  type TeamRole,
  type PersonAction,
} from "../../api/staff-directory";
import {
  adminButtonClass,
  adminPageClass,
  adminSecondaryButtonClass,
  adminSectionClass,
} from "./admin-theme";
const input =
  "mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3";
const messages = {
  role: "Görev değişince kişi tüm cihazlardan çıkarılır; yeni göreviyle tekrar giriş yapabilir.",
  revoke:
    "Tüm cihazlardaki oturumlar kapanır. Hesap açık kalır ve kişi tekrar giriş yapabilir. Parolanın ele geçtiğini düşünüyorsanız hesabı kapatın.",
  disable:
    "Kişi tüm cihazlardan çıkarılır ve yeniden giriş yapamaz. Geçmiş işlemleri korunur. Tekrar açmak için sunucu yöneticisinin yeni bir parola tanımlaması gerekir.",
};
function CreateForm({
  onDone,
  onCancel,
}: {
  onDone: (msg: string) => void;
  onCancel: () => void;
}) {
  const [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const initialPassword = String(data.get("initial")),
      ownerPassword = String(data.get("owner"));
    if (
      !initialPassword.trim() ||
      [...initialPassword].length < 12 ||
      initialPassword === ownerPassword ||
      new TextEncoder().encode(initialPassword).length > 256
    ) {
      setErr(
        "Personel için en az 12 karakterli (en fazla 256 bayt), yalnız boşluklardan oluşmayan ve kendi parolanızdan farklı bir parola kullanın.",
      );
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await addPerson({
        username: String(data.get("username")),
        displayName: String(data.get("name")),
        role: String(data.get("role")) as TeamRole,
        initialPassword,
        ownerPassword,
      });
      form.reset();
      onDone(
        "Personel hesabı açıldı. Kişi giriş yaptıktan sonra Hesabım bölümünden parolasını değiştirebilir.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Hesap açılamadı.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={adminSectionClass} aria-label="Yeni personel">
      <h2 className="text-xl font-semibold">Personel hesabı aç</h2>
      <p className="mt-1 max-w-prose text-sm text-slate-700">
        Her kişiye ayrı kullanıcı adı ve parola verin. Hesap yalnız bu işletmede
        çalışır.
      </p>
      <form
        onSubmit={submit}
        className="mt-4 grid max-w-xl gap-3 sm:grid-cols-2"
      >
        <label>
          Görünen ad
          <input
            name="name"
            required
            maxLength={120}
            autoComplete="off"
            className={input}
          />
        </label>
        <label>
          Kullanıcı adı
          <input
            name="username"
            required
            minLength={2}
            maxLength={64}
            pattern="[a-z0-9][a-z0-9._\-]{1,63}"
            title="2–64 karakter: küçük harf, rakam, nokta, alt çizgi veya kısa çizgi"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className={input}
          />
        </label>
        <label>
          Görev
          <select name="role" defaultValue="WAITER" className={input}>
            {teamRoles.map((r) => (
              <option key={r} value={r}>
                {roleNames[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          İlk personel parolası
          <input
            name="initial"
            required
            type="password"
            minLength={12}
            maxLength={256}
            autoComplete="new-password"
            aria-describedby="first-password-hint"
            className={input}
          />
        </label>
        <p
          id="first-password-hint"
          className="text-sm text-slate-600 sm:col-span-2"
        >
          En az 12 karakter seçin; ilk parolayı kişiye güvenli ve ayrı bir
          kanaldan iletin. Bu panel parolayı daha sonra göstermez.
        </p>
        <label className="sm:col-span-2">
          Sizin işletme sahibi parolanız
          <input
            name="owner"
            required
            type="password"
            maxLength={256}
            autoComplete="current-password"
            className={input}
          />
        </label>
        {err && (
          <p role="alert" className="text-rose-800 sm:col-span-2">
            {err}
          </p>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button disabled={busy} className={adminButtonClass}>
            Hesabı aç
          </button>
          <button
            disabled={busy}
            onClick={onCancel}
            type="button"
            className={adminSecondaryButtonClass}
          >
            Vazgeç
          </button>
        </div>
      </form>
    </section>
  );
}
function AccessForm({
  person,
  onDone,
  onCancel,
}: {
  person: RosterPerson;
  onDone: (msg: string) => void;
  onCancel: () => void;
}) {
  const [action, setAction] = useState<PersonAction["action"]>("role"),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (person.role === "OWNER") return;
    const form = e.currentTarget;
    const data = new FormData(form),
      ownerPassword = String(data.get("owner"));
    setBusy(true);
    setErr("");
    try {
      await changePerson(
        person.id,
        action === "role"
          ? { action, role: String(data.get("role")) as TeamRole }
          : { action },
        person.role,
        ownerPassword,
      );
      form.reset();
      onDone(
        action === "disable"
          ? "Hesap kapatıldı; oturumlar sonlandırıldı."
          : action === "role"
            ? "Görev güncellendi; yeni giriş gerekli."
            : "Personelin açık oturumları sonlandırıldı.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "İşlem tamamlanmadı.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      className="mt-4 grid max-w-md gap-3 rounded-2xl border border-orange-200 bg-orange-50/60 p-4"
    >
      <h3 className="font-bold">{person.displayName}: erişimi yönet</h3>
      <label>
        İşlem
        <select
          value={action}
          onChange={(e) => {
            setAction(e.target.value as PersonAction["action"]);
            setErr("");
          }}
          className={input}
        >
          <option value="role">Görevi değiştir</option>
          <option value="revoke">Tüm oturumları kapat</option>
          <option value="disable">Hesabı kapat</option>
        </select>
      </label>
      {action === "role" && (
        <label>
          Yeni görev
          <select name="role" required className={input}>
            {teamRoles
              .filter((r) => r !== person.role)
              .map((r) => (
                <option key={r} value={r}>
                  {roleNames[r]}
                </option>
              ))}
          </select>
        </label>
      )}
      <p className="text-sm text-slate-700">{messages[action]}</p>
      <label>
        Sizin işletme sahibi parolanız
        <input
          name="owner"
          required
          type="password"
          autoComplete="current-password"
          maxLength={256}
          className={input}
        />
      </label>
      {err && (
        <p role="alert" className="text-rose-800">
          {err}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className={adminButtonClass}>
          {action === "disable"
            ? "Hesabı kapatmayı onayla"
            : action === "revoke"
              ? "Oturumları kapatmayı onayla"
              : "Görev değişikliğini onayla"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className={adminSecondaryButtonClass}
        >
          Vazgeç
        </button>
      </div>
    </form>
  );
}
export function StaffDirectoryPage() {
  const [filter, setFilter] = useState<DirectoryStatus>("active"),
    [pages, setPages] = useState<string[]>([]),
    [revision, refresh] = useState(0);
  const [rows, setRows] = useState<RosterPerson[]>([]),
    [next, setNext] = useState<string | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null),
    [adding, setAdding] = useState(false),
    [notice, setNotice] = useState(""),
    [showLogins, setShowLogins] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError("");
    void listPeople(filter, pages.at(-1), ctrl.signal)
      .then((r) => {
        if (!ctrl.signal.aborted) {
          setRows(r.people);
          setNext(r.nextAfter);
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          setError(
            e instanceof Error ? e.message : "Personel listesi alınamadı.",
          );
          setRows([]);
          setNext(null);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [filter, pages, revision]);
  const done = (msg: string) => {
    setEditing(null);
    setAdding(false);
    setNotice(msg);
    refresh((n) => n + 1);
    titleRef.current?.focus();
  };
  function resetList() {
    setEditing(null);
    setAdding(false);
    setNotice("");
    setNext(null);
    setRows([]);
    setLoading(true);
  }
  return (
    <main className={adminPageClass}>
      <header>
        <p className="text-sm text-slate-700">İşletme yönetimi</p>
        <h1 ref={titleRef} tabIndex={-1} className="mt-1 text-3xl font-bold">
          Personel ve erişim
        </h1>
        <p className="mt-2 max-w-prose text-slate-700">
          Kimlerin giriş yapabildiğini görün, görevleri düzenleyin veya açık
          cihaz oturumlarını kapatın.
        </p>
      </header>
      <p
        aria-live="polite"
        role="status"
        className={
          notice
            ? "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900"
            : "sr-only"
        }
      >
        {notice}
      </p>
      <section className={adminSectionClass}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="text-sm font-semibold">
            Hesap durumu
            <select
              value={filter}
              className={input}
              onChange={(e) => {
                resetList();
                setFilter(e.target.value as DirectoryStatus);
                setPages([]);
              }}
            >
              <option value="active">Açık hesaplar</option>
              <option value="disabled">Kapalı hesaplar</option>
              <option value="all">Tümü</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={adminSecondaryButtonClass}
              aria-pressed={showLogins}
              onClick={() => setShowLogins((v) => !v)}
            >
              {showLogins
                ? "Kullanıcı adlarını gizle"
                : "Kullanıcı adlarını göster"}
            </button>
            <button
              type="button"
              className={adminSecondaryButtonClass}
              onClick={() => {
                setEditing(null);
                refresh((n) => n + 1);
              }}
            >
              Listeyi yenile
            </button>
            <button
              type="button"
              aria-expanded={adding}
              className={adminButtonClass}
              onClick={() => {
                setAdding((v) => !v);
                setEditing(null);
                setNotice("");
              }}
            >
              Personel ekle
            </button>
          </div>
        </div>
        {loading ? (
          <p role="status" className="mt-5">
            Personel listesi yükleniyor…
          </p>
        ) : error ? (
          <p role="alert" className="mt-5 text-rose-800">
            {error}
          </p>
        ) : rows.length === 0 ? (
          <p className="mt-5">Bu görünümde personel yok.</p>
        ) : (
          <ul
            className="mt-4 divide-y divide-slate-200"
            aria-label="Personel listesi"
          >
            {rows.map((p) => (
              <li key={p.id} className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words font-semibold">
                      {p.displayName}
                      {showLogins && (
                        <span className="font-normal text-slate-600">
                          {" "}
                          · {p.username}
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm text-slate-700">
                      {roleNames[p.role]} ·{" "}
                      {p.isActive ? "Hesap açık" : "Hesap kapalı"} ·{" "}
                      {p.activeSessions} geçerli oturum
                    </p>
                  </div>
                  {p.role === "OWNER" ? (
                    <span className="text-xs text-slate-600">
                      Sahip yetkisi panelden değiştirilemez
                    </span>
                  ) : p.isActive ? (
                    <button
                      className={adminSecondaryButtonClass}
                      type="button"
                      aria-label={
                        (showLogins ? p.username : p.displayName) +
                        " için erişimi yönet"
                      }
                      aria-expanded={editing === p.id}
                      onClick={() => {
                        setEditing(editing === p.id ? null : p.id);
                        setAdding(false);
                        setNotice("");
                      }}
                    >
                      Erişimi yönet
                    </button>
                  ) : null}
                </div>
                {editing === p.id &&
                  !adding &&
                  p.isActive &&
                  p.role !== "OWNER" && (
                    <AccessForm
                      person={p}
                      onDone={done}
                      onCancel={() => setEditing(null)}
                    />
                  )}
              </li>
            ))}
          </ul>
        )}
        {(pages.length > 0 || next) && (
          <nav
            aria-label="Personel sayfaları"
            className="mt-4 flex flex-wrap gap-3"
          >
            <button
              className={adminSecondaryButtonClass}
              disabled={loading || !pages.length}
              onClick={() => {
                resetList();
                setPages((p) => p.slice(0, -1));
              }}
            >
              Önceki sayfa
            </button>
            <button
              className={adminSecondaryButtonClass}
              disabled={loading || !next}
              onClick={() => {
                if (next) {
                  resetList();
                  setPages((p) => [...p, next]);
                }
              }}
            >
              Sonraki sayfa
            </button>
          </nav>
        )}
      </section>
      {adding && <CreateForm onDone={done} onCancel={() => setAdding(false)} />}
    </main>
  );
}
