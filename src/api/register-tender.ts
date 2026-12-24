import { fetchJSON } from "./client";

export interface RegisterIntent {
  orderId: string;
  method: "CASH" | "TERMINAL";
  expectedRemainingCents: number;
  amountCents: number;
  tipCents: number;
  idempotencyKey: string;
}

/** Records money already received. This is not a terminal charge request. */
export const postRegisterIntent = (tableId: string, intent: RegisterIntent) =>
  fetchJSON<{ id: string; status: string }>(
    "/api/admin/tables/" + encodeURIComponent(tableId) + "/cash-settle",
    { method: "POST", body: JSON.stringify(intent) },
  );
