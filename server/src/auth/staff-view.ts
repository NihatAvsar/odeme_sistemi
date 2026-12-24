// The browser's non-secret display context is an additional precondition, never an authorization claim.
// Older scripts without a view header still undergo the ordinary cookie, role, and restaurant checks.
export const STAFF_VIEW_HEADER = 'x-staff-view';
export function staffViewMatches(
  value: string | undefined,
  actor: { id: string; restaurantId: string; role: string },
) {
  if (value === undefined) return true;
  return value === [actor.restaurantId, actor.id, actor.role].map(encodeURIComponent).join('/');
}
