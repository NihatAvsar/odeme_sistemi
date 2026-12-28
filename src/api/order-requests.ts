import { fetchJSON } from './client';

export type RequestedItemDto = {
  menuItemId: string;
  quantity: number;
  optionIds?: string[];
  label?: string;
  unitPriceMinor?: number;
  basketDiscountMinor?: number;
};

export type OrderRequestDto = {
  id: string;
  tableSessionId: string;
  couponCode?: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requestedBy?: string | null;
  note?: string | null;
  items: RequestedItemDto[];
  tableSession?: { table?: { id: string; code: string } };
  createdAt: string;
};

export async function createOrderRequest(input: {
  tableId: string;
  requestKey?: string;
  recoverable?: true;
  requestedBy?: string;
  note?: string;
  couponCode?: string;
  items: RequestedItemDto[];
}) {
  return fetchJSON<OrderRequestDto>('/api/order-requests', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getGuestOrderStatus(requestKey: string) {
  return fetchJSON<Pick<OrderRequestDto, 'id' | 'tableSessionId' | 'status'>>('/api/order-requests/status', {
    headers: { 'X-Order-Request-Key': requestKey },
  });
}

export async function getPendingOrderRequests() {
  return fetchJSON<OrderRequestDto[]>('/api/order-requests?status=PENDING_APPROVAL', { signal: AbortSignal.timeout(15_000) });
}

export async function approveOrderRequest(id: string, adminName = 'Admin') {
  return fetchJSON(`/api/order-requests/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ adminName }),
    signal: AbortSignal.timeout(15_000),
  });
}

export async function rejectOrderRequest(id: string, adminName = 'Admin', reason = 'Rejected') {
  return fetchJSON(`/api/order-requests/${id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ adminName, reason }),
    signal: AbortSignal.timeout(15_000),
  });
}
