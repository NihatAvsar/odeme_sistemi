import { z } from 'zod';
import { MAX_MINOR, toMinor } from '../lib/money.js';
const id = z.string().trim().min(1).max(128);
const money = z
  .number()
  .nonnegative()
  .max(1_000_000)
  .refine((v) => {
    try {
      toMinor(v);
      return true;
    } catch {
      return false;
    }
  }, 'En fazla iki ondalık basamak kullanın.');
const metadata = z
  .object({
    selectedItems: z
      .array(
        z
          .object({ id: z.string().min(1).max(2048), quantity: z.number().int().min(1).max(10000) })
          .strict(),
      )
      .max(100)
      .optional(),
    // Legacy clients may echo this display-only field. Never use it for authorization or persistence.
    tableId: id.optional(),
  })
  .strict();
export const paymentQuoteBody = z
  .object({
    orderId: id,
    type: z.enum(['FULL_BILL', 'ITEM_SPLIT', 'AMOUNT_SPLIT', 'TIP_ONLY']),
    amount: money.optional(),
    tipAmount: money.optional(),
    payerCount: z.number().int().min(1).max(100).optional(),
    payerName: z.string().trim().min(1).max(120).optional(),
    metadata: metadata.optional(),
  })
  .strict();
export const paymentInitiateBody = paymentQuoteBody.extend({
  checkoutMode: z.enum(['TEST', 'LIVE']).optional(),
  amount: money,
  idempotencyKey: z.string().trim().min(8).max(180),
});
export const paymentConfirmBody = z
  .object({ paymentId: id, providerRef: z.string().min(1).max(191).optional() })
  .strict();

const principalCents = z.number().int().min(1).max(MAX_MINOR);
export const registerTenderBody = z
  .object({
    orderId: id,
    method: z.enum(['CASH', 'TERMINAL']),
    expectedRemainingCents: principalCents,
    amountCents: principalCents.optional(),
    tipCents: z.number().int().min(0).max(MAX_MINOR).optional(),
    idempotencyKey: z.string().trim().min(8).max(180),
  })
  .strict();
