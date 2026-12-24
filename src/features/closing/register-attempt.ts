import type { RegisterIntent } from "../../api/register-tender";
import { parseCount } from "./closing-display";

export const MAX_REGISTER_CENTS = 9_999_999_999;
interface Scope {
  restaurantId: string;
  staffId: string;
  tableId: string;
  orderId: string;
}
export function registerStorageKey(s: Scope) {
  return (
    "masada:register:1:" +
    [s.restaurantId, s.staffId, s.tableId, s.orderId]
      .map(encodeURIComponent)
      .join(":")
  );
}
export function readRegisterAttempt(
  key: string,
  orderId: string,
): RegisterIntent | null {
  const raw = sessionStorage.getItem(key);
  if (raw === null) return null;
  const v = JSON.parse(raw);
  if (
    v?.orderId !== orderId ||
    !["CASH", "TERMINAL"].includes(v.method) ||
    ![v.expectedRemainingCents, v.amountCents, v.tipCents].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_REGISTER_CENTS,
    ) ||
    v.amountCents <= 0 ||
    v.amountCents > v.expectedRemainingCents ||
    v.amountCents + v.tipCents > MAX_REGISTER_CENTS ||
    typeof v.idempotencyKey !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(v.idempotencyKey)
  ) {
    throw new Error("Önceki kayıt ayrıntıları okunamadı.");
  }
  return {
    orderId,
    method: v.method,
    expectedRemainingCents: v.expectedRemainingCents,
    amountCents: v.amountCents,
    tipCents: v.tipCents,
    idempotencyKey: v.idempotencyKey,
  };
}
export function validateRegisterAmounts(
  remainingCents: number,
  partial: string | null,
  optionalTip: string | null,
) {
  const amount = partial === null ? remainingCents : parseCount(partial);
  const tip = optionalTip === null ? 0 : parseCount(optionalTip);
  if (amount === null || amount <= 0 || amount > remainingCents)
    throw new Error(
      "Adisyon payı sıfırdan büyük olmalı ve kalan hesabı aşmamalı.",
    );
  if (tip === null || (optionalTip !== null && tip <= 0))
    throw new Error(
      "Alınan gönüllü bahşişi girin veya bahşiş seçimini kaldırın.",
    );
  if (!Number.isSafeInteger(amount + tip) || amount + tip > MAX_REGISTER_CENTS)
    throw new Error("Bu kayıt için tutar çok yüksek.");
  return { amountCents: amount, tipCents: tip };
}
