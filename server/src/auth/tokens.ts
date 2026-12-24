import { createHash, randomBytes } from 'node:crypto';
import type { CookieOptions } from 'express';
import { env } from '../config/env.js';

export const STAFF_TTL_MS = 8 * 60 * 60 * 1000;
export const GUEST_TTL_MS = 4 * 60 * 60 * 1000;
export const STAFF_COOKIE = env.isProduction ? '__Host-service_staff' : 'service_staff';
export const GUEST_COOKIE = env.isProduction ? '__Host-table_guest' : 'table_guest';
export function createOpaqueToken() {
  return randomBytes(32).toString('base64url');
}
export function isOpaqueToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
export function tokenHash(token: string) {
  return createHash('sha256').update(token, 'ascii').digest('hex');
}
export function readCookieToken(header: string | undefined, name: string) {
  const parts = header
    ?.split(';')
    .map((p) => p.trim())
    .filter((p) => p.startsWith(name + '='));
  if (parts?.length !== 1) return null;
  const value = parts[0].slice(name.length + 1);
  return isOpaqueToken(value) ? value : null;
}
export function cookieOptions(kind: 'staff' | 'guest'): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: kind === 'staff' ? 'strict' : 'lax',
    path: '/',
  };
}
