import { io, type Socket } from 'socket.io-client';
const base =
  import.meta.env.VITE_SOCKET_URL ??
  (import.meta.env.PROD ? window.location.origin : 'http://localhost:3000');
let staff: Socket | null = null,
  guest: Socket | null = null;
const create = (kind: 'staff' | 'guest') =>
  io(base, {
    forceNew: true,
    autoConnect: false,
    withCredentials: true,
    transports: ['websocket'],
    auth: { kind },
  });
// Separate managers prevent staff credentials/rooms being reused when viewing a customer table.
export const getAdminSocket = () => (staff ??= create('staff'));
export const getSocket = () => (guest ??= create('guest'));
export function disconnectStaffSocket() {
  staff?.disconnect();
  staff = null;
}
