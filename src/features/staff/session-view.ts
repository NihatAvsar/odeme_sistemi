// Tab-local, non-secret precondition to keep a stale restaurant screen from reading or changing the current
// cookie's restaurant after another tab switches accounts. It is never used to authenticate or grant access.
type View = { id: string; restaurantId: string; role: string };
let active: string | null = null;
export const staffViewKey = (v: View) => [v.restaurantId, v.id, v.role].map(encodeURIComponent).join('/');
export const updateStaffView = (v: View | null) => {
  active = v ? staffViewKey(v) : null;
};
export const getStaffView = () => active;
export function needsStaffView(path: string, method: string) {
  const pathname = path.split('?')[0];
  return (
    pathname.startsWith('/api/admin/') ||
    ['/api/staff/password', '/api/staff/logout'].includes(pathname) ||
    (pathname === '/api/order-requests' && method === 'GET') ||
    /^\/api\/order-requests\/[^/]+\/(approve|reject)$/.test(pathname)
  );
}
// Only the fact that authentication changed crosses tabs. No usernames, roles, tokens, or storage.
const name = 'restaurant-staff-changed-v1';
let ownChannel: BroadcastChannel | null = null;
export function watchStaffChanges(onChange: () => void) {
  try {
    const channel = new BroadcastChannel(name);
    ownChannel = channel;
    channel.onmessage = (event) => {
      if (event.data === 'changed') onChange();
    };
    return () => {
      channel.close();
      if (ownChannel === channel) ownChannel = null;
    };
  } catch {
    return () => {};
  } // Focus, pageshow, and the HTTP precondition still apply.
}
export function announceStaffChange() {
  // Sending from our listening channel delivers only to *other* tabs, not our own freshly mounted form.
  try {
    if (ownChannel) ownChannel.postMessage('changed');
    else {
      const temporary = new BroadcastChannel(name);
      temporary.postMessage('changed');
      temporary.close();
    }
  } catch {
    /* Browsers with disabled channels still check on return and before accepting scoped requests. */
  }
}
