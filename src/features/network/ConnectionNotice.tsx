import { useEffect, useState } from "react";

/** The browser's connectivity hint is not a bank receipt, API health check, or instruction to replay a mutation. */
export function ConnectionNotice() {
  const [status, setStatus] = useState<"online" | "offline" | "restored">(() =>
    navigator.onLine ? "online" : "offline",
  );
  useEffect(() => {
    const offline = () => setStatus("offline");
    const online = () =>
      setStatus((current) => (current === "offline" ? "restored" : current));
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, []);
  if (status === "online") return null;
  return (
    <aside
      role="status"
      aria-live="polite"
      className={
        "border-b px-4 py-2.5 text-sm " +
        (status === "offline"
          ? "border-amber-300 bg-amber-50 text-amber-950"
          : "border-emerald-200 bg-emerald-50 text-emerald-950")
      }
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div>
          <strong>
            {status === "offline"
              ? "İnternet bağlantısı kesildi."
              : "Cihaz yeniden ağa bağlandı."}
          </strong>{" "}
          {status === "offline"
            ? "Ekrandaki hesap güncel olmayabilir."
            : "Bu, sipariş veya ödemenin tamamlandığı anlamına gelmez."}{" "}
          Onay verdiyseniz tekrar göndermeden önce işlem durumunu kontrol edin.
        </div>
        {status === "restored" && (
          <button
            type="button"
            className="min-h-11 rounded-md px-2 font-semibold underline"
            onClick={() => setStatus("online")}
          >
            Bildirimi kapat
          </button>
        )}
      </div>
    </aside>
  );
}
