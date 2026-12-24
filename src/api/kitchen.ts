import { fetchJSON } from './client';

export type KitchenStatus = 'NEW' | 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';

export type KitchenTicketDto = {
  id: string;
  nameSnapshot: string;
  quantity: number;
  notes?: string | null;
  selectedOptions?: unknown;
  kitchenStatus: KitchenStatus;
  createdAt: string;
  order: {
    session: { table: { code: string } };
  };
};

export async function getKitchenTickets() {
  return fetchJSON<KitchenTicketDto[]>('/api/admin/kitchen/tickets');
}

export async function updateKitchenTicket(id: string, status: KitchenStatus, expectedStatus: KitchenStatus) {
  return fetchJSON<KitchenTicketDto>(`/api/admin/kitchen/tickets/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, expectedStatus }),
  });
}
