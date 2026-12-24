import { fetchJSON } from './client';
export type StaffRole = 'OWNER' | 'CASHIER' | 'WAITER' | 'KITCHEN';
export type StaffIdentity = {
  id: string;
  username: string;
  displayName: string;
  role: StaffRole;
  restaurantId: string;
  restaurant: { name: string; slug: string };
};
export function removeLegacyCredentials() {
  // Upgrade only. Never read or send old passwords or treat a client flag as authenticated.
  try {
    localStorage.removeItem('admin_secret');
    localStorage.removeItem('admin_secret_v2');
    sessionStorage.removeItem('admin_unlocked');
    sessionStorage.removeItem('admin_prompt_seen');
  } catch {
    /* Storage-disabled browsers still use the HttpOnly session cookie. */
  }
}
export async function loginStaff(restaurantSlug: string, username: string, password: string) {
  const { staff } = await fetchJSON<{ staff: StaffIdentity }>('/api/staff/login', {
    method: 'POST',
    body: JSON.stringify({ restaurantSlug, username, password }),
  });
  return staff;
}
export async function currentStaff() {
  try {
    return (await fetchJSON<{ staff: StaffIdentity }>('/api/staff/session')).staff;
  } catch (e) {
    if (e instanceof Error && 'status' in e && e.status === 401) return null;
    throw e;
  }
}
export const logoutStaff = () =>
  fetchJSON<{ ok: boolean }>('/api/staff/logout', { method: 'POST', body: '{}' });
