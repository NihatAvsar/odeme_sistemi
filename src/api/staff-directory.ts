import { fetchJSON } from './client';
import type { StaffRole } from './admin-auth';
export type TeamRole = Exclude<StaffRole, 'OWNER'>;
export type RosterPerson = {
  id: string;
  username: string;
  displayName: string;
  role: StaffRole;
  isActive: boolean;
  activeSessions: number;
};
export type DirectoryStatus = 'active' | 'disabled' | 'all';
export type NewPerson = {
  username: string;
  displayName: string;
  role: TeamRole;
  initialPassword: string;
  ownerPassword: string;
};
export type PersonAction = { action: 'role'; role: TeamRole } | { action: 'disable' | 'revoke' };
export const roleNames: Record<StaffRole, string> = {
  OWNER: 'İşletme sahibi',
  CASHIER: 'Kasiyer',
  WAITER: 'Servis',
  KITCHEN: 'Mutfak',
};
export const teamRoles = ['CASHIER', 'WAITER', 'KITCHEN'] as const;
export const listPeople = (status: DirectoryStatus, after: string | undefined, signal?: AbortSignal) => {
  const params = new URLSearchParams({ status });
  if (after) params.set('after', after);
  return fetchJSON<{ people: RosterPerson[]; nextAfter: string | null }>('/api/admin/staff?' + params, {
    signal,
  });
};
export const addPerson = (input: NewPerson) =>
  fetchJSON<{ person: RosterPerson }>('/api/admin/staff', { method: 'POST', body: JSON.stringify(input) });
export const changePerson = (id: string, action: PersonAction, expectedRole: TeamRole, ownerPassword: string) =>
  fetchJSON<{ ok: true }>('/api/admin/staff/' + encodeURIComponent(id) + '/access', {
    method: 'POST',
    body: JSON.stringify({ ...action, expectedRole, ownerPassword }),
  });
export const saveOwnPassword = (currentPassword: string, nextPassword: string) =>
  fetchJSON<{ ok: true }>('/api/staff/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, nextPassword }),
  });
