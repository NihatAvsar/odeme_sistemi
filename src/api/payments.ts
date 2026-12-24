import { fetchJSON } from './client';
import type { SelectedItem } from '../types/billing';
export type PaymentType = 'FULL_BILL' | 'ITEM_SPLIT' | 'AMOUNT_SPLIT' | 'TIP_ONLY';
export type PaymentStatus = 'INITIATED' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'REFUNDED';
export type QuoteInput = {
  orderId: string;
  type: PaymentType;
  amount?: number;
  tipAmount?: number;
  payerCount?: number;
  metadata?: { selectedItems: SelectedItem[] };
};
export type CheckoutMode = 'TEST' | 'LIVE' | 'DISABLED';
export type PaymentQuote = {
  checkoutMode: CheckoutMode;
  amount: number;
  tipAmount: number;
  total: number;
  currency: string;
  amountMinor: number;
  tipMinor: number;
  totalMinor: number;
};
export type PaymentInitiateInput = QuoteInput & {
  amount: number;
  idempotencyKey: string;
  checkoutMode: Exclude<CheckoutMode, 'DISABLED'>;
};
export type PaymentReceipt = {
  id: string;
  status: PaymentStatus;
  amount: string | number;
  tipAmount: string | number;
  currency: string;
  isTest?: boolean;
  provider?: string;
};
type Initiated = { payment: PaymentReceipt; intent: { status: string; redirectUrl?: string | null } };
export const quotePayment = (input: QuoteInput) =>
  fetchJSON<PaymentQuote>('/api/payments/quote', { method: 'POST', body: JSON.stringify(input) });
export const initiatePayment = (input: PaymentInitiateInput) =>
  fetchJSON<Initiated>('/api/payments/initiate', { method: 'POST', body: JSON.stringify(input) });
export const confirmPayment = (input: { paymentId: string }) =>
  fetchJSON<PaymentReceipt>('/api/payments/confirm', { method: 'POST', body: JSON.stringify(input) });
export const getPaymentStatus = (paymentId: string) =>
  fetchJSON<PaymentReceipt>(`/api/payments/${encodeURIComponent(paymentId)}/status`, { cache: 'no-store' });
