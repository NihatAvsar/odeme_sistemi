import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
const keyLength = 64;
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, keyLength, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
export const validLoginPassword = (p: unknown): p is string =>
  typeof p === 'string' && p.length > 0 && Buffer.byteLength(p, 'utf8') <= 256;
export const validNewPassword = (p: unknown): p is string =>
  validLoginPassword(p) && [...p].length >= 12 && p.trim().length > 0;
export async function hashPassword(password: string) {
  if (!validNewPassword(password))
    throw new Error('Parola en az 12 karakter, en fazla 256 UTF-8 baytı olmalı.');
  const salt = randomBytes(16);
  return 'scrypt-v1:' + salt.toString('hex') + ':' + (await derive(password, salt)).toString('hex');
}
const dummy = 'scrypt-v1:' + '0'.repeat(32) + ':' + '0'.repeat(128);
export async function verifyPassword(password: string, stored?: string | null) {
  if (!validLoginPassword(password)) return false;
  const match = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(stored ?? dummy);
  if (!match) return false;
  const key = await derive(password, Buffer.from(match[1], 'hex'));
  return timingSafeEqual(key, Buffer.from(match[2], 'hex')) && !!stored;
}
