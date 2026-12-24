import { useRef, useState } from "react";
import { ApiError } from "../../api/client";
import {
  postRegisterIntent,
  type RegisterIntent,
} from "../../api/register-tender";
import { useStaffIdentity } from "../staff/StaffContext";
import { money } from "./closing-display";
import {
  readRegisterAttempt,
  registerStorageKey,
  validateRegisterAmounts,
} from "./register-attempt";

type Method = RegisterIntent["method"];
interface Props {
  tableId: string;
  tableCode: string;
  orderId: string;
  remainingCents: number;
  onRefresh: () => Promise<void>;
}
const button =
  "rounded-lg border border-emerald-700 bg-white px-3 py-2 text-sm font-semibold text-emerald-900 disabled:opacity-60";
const noun = (method: Method) => (method === "CASH" ? "nakit" : "fiziksel POS");
const field =
  "mt-1 block w-full min-w-0 rounded-lg border border-slate-400 bg-white px-3 py-2 text-slate-900";
const decisiveErrors = new Set([
  "PAYMENT_QUOTE_CHANGED",
  "BALANCE_RESERVED",
  "AMOUNT_EXCEEDS_AVAILABLE",
  "ORDER_NOT_FOUND",
  "ORDER_CLOSED",
  "ORDER_NOT_OPEN",
  "TABLE_UNAVAILABLE",
  "INVALID_AMOUNT",
  "HISTORICAL_SERVICE_CHARGE",
]);
export function RegisterTender({
  tableId,
  tableCode,
  orderId,
  remainingCents,
  onRefresh,
}: Props) {
  const staff = useStaffIdentity();
  const storageKey = registerStorageKey({
    restaurantId: staff.restaurantId,
    staffId: staff.id,
    tableId,
    orderId,
  });
  const [restored] = useState(() => {
    try {
      return {
        attempt: readRegisterAttempt(storageKey, orderId),
        blocked: false,
      };
    } catch {
      return { attempt: null, blocked: true };
    }
  });
  const [pending, setPending] = useState<RegisterIntent | null>(
    restored.attempt,
  );
  const [mode, setMode] = useState<Method | null>(null);
  const [portion, setPortion] = useState<"all" | "part">("all");
  const [amount, setAmount] = useState(""),
    [tip, setTip] = useState(""),
    [includeTip, setIncludeTip] = useState(false);
  const [error, setError] = useState(""),
    [sending, setSending] = useState(false),
    [posted, setPosted] = useState(false);
  const inFlight = useRef(false);
  const [mustRefresh, setMustRefresh] = useState(false);
  let values: { amountCents: number; tipCents: number } | null = null,
    validation = "";
  try {
    values = validateRegisterAmounts(
      remainingCents,
      portion === "part" ? amount : null,
      includeTip ? tip : null,
    );
  } catch (e) {
    validation = e instanceof Error ? e.message : "Tutarı kontrol edin.";
  }

  async function submit() {
    if (
      inFlight.current ||
      posted ||
      mustRefresh ||
      restored.blocked ||
      (!pending && (!mode || !values))
    )
      return;
    let intent = pending;
    // Preserve the exact posted body before making a network request. A second click, lost response or
    // reload must retry the original operation, never generate a second physical-collection record.
    if (!intent) {
      try {
        intent = readRegisterAttempt(storageKey, orderId);
        if (intent) {
          setPending(intent);
          setError(
            "Bu sekmede önceki bir kayıt bulundu. Önce aynı kaydı kontrol edin.",
          );
          return;
        }
        intent = {
          orderId,
          method: mode!,
          expectedRemainingCents: remainingCents,
          ...values!,
          idempotencyKey: crypto.randomUUID(),
        };
        sessionStorage.setItem(storageKey, JSON.stringify(intent));
      } catch {
        setError(
          "Sekme depolaması kullanılamıyor. Çifte kayıt riskine karşı istek gönderilmedi.",
        );
        return;
      }
    }
    inFlight.current = true;
    setSending(true);
    setError("");
    setPending(intent);
    try {
      const receipt = await postRegisterIntent(tableId, intent);
      if (!receipt?.id || receipt.status !== "SUCCESS")
        throw new Error("Kayıt durumu doğrulanamadı.");
      setPosted(true);
      // If the tab storage has become unavailable, a later retry still has the same idempotency key.
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* SUCCESS already confirmed by API. */
      }
      setPending(null);
      try {
        await onRefresh();
      } catch {
        setError(
          "Kayıt doğrulandı ama masa yenilenemedi. Yeni kayıt açmadan masayı yenileyin.",
        );
      }
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        decisiveErrors.has(e.code ?? "")
      ) {
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          /* fail safe on next render */
        }
        setPending(null);
        setMustRefresh(true);
        setError(e.message + " Kalan hesabı yenileyip yeniden kontrol edin.");
      } else {
        setError(
          "Kaydın sonucu kesinleşmedi. Müşteriden yeniden ödeme almayın. Yalnızca aynı kaydı kontrol edin.",
        );
      }
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }
  async function refresh() {
    try {
      await onRefresh();
      setMustRefresh(false);
      setPosted(false);
      setError("");
      setMode(null);
      setPortion("all");
      setIncludeTip(false);
      setAmount("");
      setTip("");
    } catch {
      setError("Masa yenilenemedi. Sonucu doğrulamadan yeni kayıt açmayın.");
    }
  }
  if (remainingCents <= 0 && !pending) return null;
  return (
    <section
      aria-label="Kasa tahsilatı"
      className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4"
    >
      <p className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
        Kasa kaydı
      </p>
      <h2 className="mt-1 text-lg font-semibold">
        Kalan {money(remainingCents)}
      </h2>
      <p className="mt-1 text-sm text-slate-700">
        Buradan kart çekilmez. Yalnızca teslim aldığınız nakdi veya onaylı POS
        slipini kaydedin.
      </p>
      {restored.blocked ? (
        <p role="alert" className="mt-3 text-sm">
          Bu sekmenin önceki kasa kaydı okunamıyor. Yeni kayıt açmadan gün sonu
          ve slipleri kontrol edin.
        </p>
      ) : posted ? (
        <div className="mt-3">
          <p role="status" className="font-semibold text-emerald-900">
            Tahsilat kaydedildi.
          </p>
          <button
            type="button"
            className={button + " mt-2"}
            disabled={sending}
            onClick={() => void refresh()}
          >
            Kalan hesabı güncelle
          </button>
        </div>
      ) : pending ? (
        <div className="mt-3 rounded-xl border border-amber-300 bg-white p-3">
          <p role="status" className="text-sm">
            {sending
              ? "Kasa kaydı bekleniyor."
              : "Bu ödeme için doğrulanması gereken kasa kaydı var."}
          </p>
          <p className="mt-1 text-sm">
            Masa {tableCode}: {money(pending.amountCents)} adisyon +{" "}
            {money(pending.tipCents)} bahşiş, {noun(pending.method)}.
          </p>
          <button
            type="button"
            disabled={sending}
            onClick={() => void submit()}
            className={button + " mt-3"}
          >
            Aynı kasa kaydını kontrol et
          </button>
        </div>
      ) : !mode ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {(["CASH", "TERMINAL"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={button}
              onClick={() => {
                setMode(m);
                setError("");
              }}
            >
              {m === "CASH" ? "Nakit aldım" : "POS slipi aldım"}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="mt-3 space-y-3 rounded-xl border border-emerald-200 bg-white p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="space-y-2">
            <legend className="mb-2 font-semibold">
              Adisyona ne kadar işlensin?
            </legend>
            <label className="mr-4 inline-flex items-center gap-2">
              <input
                type="radio"
                name="tender-portion"
                checked={portion === "all"}
                onChange={() => setPortion("all")}
              />{" "}
              Kalanın tamamı
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="radio"
                name="tender-portion"
                checked={portion === "part"}
                onChange={() => setPortion("part")}
              />{" "}
              Kısmi tutar
            </label>
          </fieldset>
          {portion === "part" && (
            <label className="block text-sm font-medium">
              Alınan adisyon payı (TL)
              <input
                className={field}
                inputMode="decimal"
                autoComplete="off"
                maxLength={11}
                placeholder="Örn. 125,50"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={includeTip}
              onChange={(e) => setIncludeTip(e.target.checked)}
            />{" "}
            Gönüllü bahşiş alındı
          </label>
          {includeTip && (
            <label className="block text-sm font-medium">
              Alınan bahşiş (TL)
              <input
                className={field}
                inputMode="decimal"
                autoComplete="off"
                maxLength={11}
                placeholder="Örn. 10,00"
                value={tip}
                onChange={(e) => setTip(e.target.value)}
              />
            </label>
          )}
          <div
            aria-live="polite"
            className="rounded-lg bg-slate-50 p-3 text-sm"
          >
            {values ? (
              <>
                <p>
                  Masa <b>{tableCode}</b> için{" "}
                  <b>{money(values.amountCents + values.tipCents)}</b>{" "}
                  {noun(mode)} tahsilatı kaydedilecek.
                </p>
                <p className="mt-1">
                  Adisyon payı {money(values.amountCents)} · Bahşiş{" "}
                  {money(values.tipCents)}
                </p>
                <p className="mt-1 font-semibold">
                  {remainingCents === values.amountCents
                    ? "Adisyon kapatılacak."
                    : "Kayıt sonrası kalan: " +
                      money(remainingCents - values.amountCents)}
                </p>
              </>
            ) : (
              validation
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={!values || mustRefresh}
              className="rounded-lg bg-emerald-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Tahsilatı onayla
            </button>
            <button
              type="button"
              className={button}
              disabled={mustRefresh}
              onClick={() => {
                setMode(null);
                setPortion("all");
                setIncludeTip(false);
                setAmount("");
                setTip("");
                setError("");
              }}
            >
              Vazgeç
            </button>
          </div>
        </form>
      )}
      {error && (
        <div role="alert" className="mt-3 text-sm text-rose-800">
          {error}{" "}
          {(!pending || posted) && (
            <button
              type="button"
              className="underline"
              disabled={sending}
              onClick={() => void refresh()}
            >
              Masayı yenile
            </button>
          )}
        </div>
      )}
    </section>
  );
}
