import { fetchJSON } from './client';

export type BillIntegrity = {
  state: 'ALIGNED' | 'REVIEW_REQUIRED' | 'LIMIT_REACHED';
  issues: (
    | 'BILL_BALANCE'
    | 'BILL_LINE'
    | 'POSTED_TOTAL'
    | 'RECEIPT_EVIDENCE'
    | 'LEGACY_HOLD'
    | 'RESERVED_TOTAL'
    | 'RESERVED_ITEMS'
    | 'CHECK_LIMIT'
  )[];
  balance: null | {
    totalCents: number | null;
    paidCents: number | null;
    remainingCents: number | null;
    postedPrincipalCents: number | null;
    reservedPrincipalCents: number | null;
  };
  checkedAt: string;
};

export const getBillIntegrity = (tableId: string, orderId: string, signal?: AbortSignal) =>
  fetchJSON<BillIntegrity>(
    '/api/admin/tables/' +
      encodeURIComponent(tableId) +
      '/bills/' +
      encodeURIComponent(orderId) +
      '/integrity',
    { signal },
  );
