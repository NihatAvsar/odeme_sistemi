import type { TLSSocket } from 'node:tls';
import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { env } from '../config/env.js';
import { resolveStaff, type StaffRole } from '../auth/staff-session.js';
import { resolveGuest } from '../auth/guest-session.js';
import { prisma } from './prisma.js';
export type RealtimeEvents = {
  'order.updated': (p: { tableId: string; orderId: string }) => void;
  'payment.updated': (p: { tableId: string }) => void;
  'tables.created': (p: { restaurantId: string; count: number }) => void;
  'table.updated': (p: { tableId: string; status: string }) => void;
  'order-request.created': (p: { tableId: string; orderRequestId: string }) => void;
  'order-request.updated': (p: { tableId: string; orderRequestId: string; status: string }) => void;
  'menu.updated': (p: { restaurantId: string }) => void;
  'kitchen.ticket.created': (p: { restaurantId: string; orderId: string }) => void;
  'kitchen.ticket.updated': (p: { tableId: string } | { restaurantId: string; orderItemId: string; status: string }) => void;
  'table.action.created': (p: {
    restaurantId: string;
    tableId: string;
    actionId: string;
    type: string;
  }) => void;
  'table.action.updated': (p: {
    restaurantId: string;
    tableId: string;
    actionId: string;
    status: string;
  }) => void;
};
type Event = keyof RealtimeEvents;
type Audience =
  | { kind: 'staff'; restaurantId: string; role: StaffRole; expiresAt: Date }
  | { kind: 'guest'; restaurantId: string; tableId: string; visitId: string; open: boolean; expiresAt: Date };
async function audience(socket: Socket): Promise<Audience | null> {
  if (socket.handshake.auth?.kind === 'staff') {
    const s = await resolveStaff(socket.handshake.headers.cookie);
    return s
      ? { kind: 'staff', restaurantId: s.staff.restaurantId, role: s.staff.role, expiresAt: s.expiresAt }
      : null;
  }
  if (socket.handshake.auth?.kind !== 'guest') return null;
  const g = await resolveGuest(socket.handshake.headers.cookie);
  return g
    ? {
        kind: 'guest',
        open: g.tableSession.status === 'OPEN',
        restaurantId: g.tableSession.restaurantId,
        tableId: g.tableSession.tableId,
        visitId: g.tableSessionId,
        expiresAt: g.expiresAt,
      }
    : null;
}
export function staffMayReceive(role: StaffRole, event: Event) {
  if (role === 'OWNER') return true;
  if (role === 'KITCHEN') return event.startsWith('kitchen.');
  return !event.startsWith('kitchen.') && event !== 'menu.updated';
}
export class RealtimeGateway {
  private io: SocketIOServer | null = null;
  /** Socket.IO owns this HTTP listener; closing it retires sockets, then drains outstanding HTTP requests. */
  async close() {
    const io = this.io; this.io = null;
    if (io) await io.close();
  }
  attach(server: HttpServer, trustPeer?: (ip: string, index: number) => boolean) {
    const io = (this.io = new SocketIOServer(server, {
      cors: { origin: env.corsOrigins, credentials: true },
      allowRequest: (req, cb) => {
        const origin = req.headers.origin;
        const allowedOrigin = origin ? env.corsOrigins.includes(origin) : !env.isProduction;
        const ip = req.socket.remoteAddress;
        const tls =
          (req.socket as TLSSocket).encrypted === true ||
          Boolean(ip && trustPeer?.(ip, 0) && req.headers['x-forwarded-proto'] === 'https');
        cb(null, allowedOrigin && (!env.isProduction || tls));
      },
    }));
    io.use(async (socket, next) => {
      try {
        const a = await audience(socket);
        if (!a) {
          next(new Error('Oturum gerekli.'));
          return;
        }
        socket.data.audience = a;
        next();
      } catch {
        next(new Error('Oturum doğrulanamadı.'));
      }
    });
    io.on('connection', (socket) => {
      const a = socket.data.audience as Audience;
      const timer = setTimeout(
        () => socket.disconnect(true),
        Math.max(0, a.expiresAt.getTime() - Date.now()),
      );
      timer.unref();
      socket.once('disconnect', () => clearTimeout(timer));
      if (a.kind === 'staff') {
        void socket.join('staff:' + a.restaurantId);
        return;
      }
      void socket.join(['table:' + a.tableId, 'menu:' + a.restaurantId]);
      // Joining an order by id is not authorization; it must belong to this visit.
      socket.on('order:join', async (id: unknown) => {
        if (typeof id !== 'string' || !id.length || id.length > 128) return;
        try {
          const owned = await prisma.order.findFirst({
            where: { id, sessionId: a.visitId },
            select: { id: true },
          });
          if (socket.connected && owned) await socket.join('order:' + id);
        } catch {
          socket.disconnect(true);
        }
      });
      // No arbitrary table/restaurant/admin join handlers. Rooms are derived from verified cookies.
    });
  }
  private deliver<E extends Event>(
    room: string,
    event: E,
    payload: Parameters<RealtimeEvents[E]>[0],
    eligible: (a: Audience) => boolean,
  ) {
    const io = this.io;
    if (!io) return;
    const ids = io.sockets.adapter.rooms.get(room);
    if (!ids) return;
    for (const id of ids) {
      const s = io.sockets.sockets.get(id);
      if (!s) continue;
      // Recheck at delivery, not just on connect: sign-out, disabled staff and closed/rotated visits take effect.
      void audience(s)
        .then((a) => {
          if (!a) {
            s.disconnect(true);
            return;
          }
          if (s.connected && eligible(a)) {
            if (event === 'payment.updated' && 'tableId' in payload)
              s.emit(event, { tableId: payload.tableId });
            else s.emit(event, payload);
          }
        })
        .catch(() => s.disconnect(true));
    }
  }
  emitToTable<E extends Event>(id: string, event: E, payload: Parameters<RealtimeEvents[E]>[0]) {
    this.deliver('table:' + id, event, payload, (a) => a.kind === 'guest' && a.open && a.tableId === id);
  }
  emitToOrder<E extends Event>(id: string, event: E, payload: Parameters<RealtimeEvents[E]>[0]) {
    this.deliver('order:' + id, event, payload, (a) => a.kind === 'guest');
  }
  emitToRestaurant<E extends Event>(id: string, event: E, payload: Parameters<RealtimeEvents[E]>[0]) {
    this.deliver(
      'staff:' + id,
      event,
      payload,
      (a) => a.kind === 'staff' && a.restaurantId === id && staffMayReceive(a.role, event),
    );
    if (event === 'menu.updated')
      this.deliver(
        'menu:' + id,
        event,
        payload,
        (a) => a.kind === 'guest' && a.open && a.restaurantId === id,
      );
  }
}
export const realtimeGateway = new RealtimeGateway();
