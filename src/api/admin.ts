import { fetchJSON } from './client';

export type AdminTableDto = {
  id: string;
  restaurantId: string;
  code: string;
  qrToken: string;
  name?: string | null;
  status: string;
  releaseAt?: string | null;
  sessions: Array<{
    id: string;
    orders: Array<{
      id: string;
      status: string;
      subtotal: string | number;
      remaining: string | number;
      items: Array<{
        id: string;
        nameSnapshot: string;
        quantity: number;
        paidQuantity: number;
        status: string;
      }>;
    }>;
    requests?: Array<{
      id: string;
      status: string;
      requestedBy?: string | null;
      note?: string | null;
      items?: Array<{ menuItemId: string; quantity: number; optionIds?: string[] }>;
      createdAt: string;
    }>;
  }>;
};

export async function getAdminTables() {
  return fetchJSON<AdminTableDto[]>('/api/admin/tables');
}

export async function createAdminTables(input: { restaurantId?: string; count: number; namePrefix?: string; capacity?: number; startCode?: number }) {
  return fetchJSON<{ tables: Array<{ id: string; code: string; name: string | null; qrToken: string }> }>('/api/admin/tables', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getAdminTable(tableId: string) {
  return fetchJSON<AdminTableDto>(`/api/admin/tables/${tableId}`);
}

export async function updateAdminTableStatus(tableId: string, status: 'AVAILABLE' | 'RESERVED') {
  return fetchJSON<AdminTableDto>(`/api/admin/tables/${tableId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}
