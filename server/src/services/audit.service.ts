import type { PrismaClient } from '@prisma/client';
type Payload = Record<string, unknown> | null | undefined;
export type AuditLogInput = {
  restaurantId?: string | null;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  payload?: Payload;
  requestId?: string;
};
const states = new Set([
  'AVAILABLE',
  'OCCUPIED',
  'CLEANING',
  'RESERVED',
  'DISABLED',
  'OPEN',
  'CLOSED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'ACKNOWLEDGED',
  'RESOLVED',
  'NEW',
  'PREPARING',
  'READY',
  'SERVED',
  'PARTIALLY_PAID',
  'PENDING_PAYMENT',
  'PAID',
]);
const actions = new Set(['CALL_WAITER', 'REQUEST_BILL', 'SEND_NOTE']);
const operations = new Set([
  'menu.create',
  'menu.update',
  'menu.stock',
  'menu.delete',
  'table.create',
  'table.status_update',
  'kitchen.ticket.update',
  'table_action.create',
  'table_action.update',
  'order_request.create',
  'order_request.approve',
  'order_request.reject',
  'settings.update',
  'promotion.create',
  'promotion.update',
]);
const entities = new Set([
  'MenuItem',
  'Table',
  'OrderItem',
  'TableAction',
  'OrderRequest',
  'RestaurantSettings',
  'Promotion',
]);
const ref = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : undefined);
const requestRef = (v: unknown) =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
    ? v
    : undefined;
function state(v: unknown): Record<string, string | boolean> {
  if (typeof v === 'string') return states.has(v) ? { status: v } : {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string | boolean> = {};
  const input = v as Record<string, unknown>;
  for (const k of ['status', 'kitchenStatus']) {
    const value = input[k];
    if (typeof value === 'string' && states.has(value)) out[k] = value;
  }
  for (const k of ['isOutOfStock', 'isActive', 'isServiceFeeEnabled']) {
    if (typeof input[k] === 'boolean') out[k] = input[k] as boolean;
  }
  return out;
}
// The business records already hold their contents. The audit stores a transition, not a second copy of them.
export function sanitizeAuditPayload(input: Payload): Record<string, unknown> | undefined {
  if (!input) return undefined;
  const out: Record<string, unknown> = { ...state(input) };
  if (typeof input.type === 'string' && actions.has(input.type)) out.type = input.type;
  if (
    typeof input.count === 'number' &&
    Number.isInteger(input.count) &&
    input.count >= 0 &&
    input.count <= 1000
  )
    out.count = input.count;
  for (const k of ['before', 'after', 'new']) {
    const fields = state(input[k]);
    if (Object.keys(fields).length) out[k] = fields;
  }
  return Object.keys(out).length ? out : undefined;
}
export function createAuditLogger(prisma: Pick<PrismaClient, 'auditLog'>) {
  return async (input: AuditLogInput) => {
    if (!operations.has(input.action) || !entities.has(input.entityType)) return;
    const payload = sanitizeAuditPayload(input.payload),
      requestId = requestRef(input.requestId);
    try {
      await prisma.auditLog.create({
        data: {
          restaurantId: ref(input.restaurantId),
          actorId: ref(input.actorId),
          action: input.action,
          entityType: input.entityType,
          entityId: ref(input.entityId),
          payload:
            payload || requestId ? ({ ...payload, ...(requestId ? { requestId } : {}) } as never) : undefined,
        },
      });
    } catch {
      console.error('Audit log write failed');
    }
  };
}
