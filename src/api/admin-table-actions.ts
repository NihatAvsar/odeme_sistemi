import { fetchJSON } from './client';
import type { TableActionDto, TableActionStatus } from './table-actions';

export async function getAdminTableActions(status: TableActionStatus | 'ALL' = 'OPEN') {
  const query = status === 'ALL' ? '' : `?status=${status}`;
  return fetchJSON<TableActionDto[]>(`/api/admin/table-actions${query}`, { signal: AbortSignal.timeout(15_000) });
}

export async function updateAdminTableAction(actionId: string, status: TableActionStatus) {
  return fetchJSON<TableActionDto>(`/api/admin/table-actions/${actionId}`, {
    method: 'PATCH',
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ status }),
  });
}
