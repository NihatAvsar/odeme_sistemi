import type { Prisma } from '@prisma/client';

export const kitchenTicketSelect = {
  id: true,
  nameSnapshot: true,
  quantity: true,
  notes: true,
  selectedOptions: true,
  kitchenStatus: true,
  createdAt: true,
  order: { select: { session: { select: { table: { select: { code: true } } } } } },
} satisfies Prisma.OrderItemSelect;

type Ticket = Prisma.OrderItemGetPayload<{ select: typeof kitchenTicketSelect }>;
type KitchenStatus = Ticket['kitchenStatus'];
export const allowedKitchenMoves: Record<KitchenStatus, readonly KitchenStatus[]> = {
  NEW: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED'],
  SERVED: [],
  CANCELLED: [],
};
export function kitchenTicketDto(ticket: Ticket) {
  const options = Array.isArray(ticket.selectedOptions)
    ? ticket.selectedOptions.flatMap((o) =>
        o &&
        typeof o === 'object' &&
        !Array.isArray(o) &&
        typeof o.group === 'string' &&
        typeof o.name === 'string'
          ? [{ group: o.group, name: o.name }]
          : [],
      )
    : [];
  return {
    id: ticket.id,
    nameSnapshot: ticket.nameSnapshot,
    quantity: ticket.quantity,
    notes: ticket.notes,
    selectedOptions: options,
    kitchenStatus: ticket.kitchenStatus,
    createdAt: ticket.createdAt,
    order: { session: { table: { code: ticket.order.session.table.code } } },
  };
}
