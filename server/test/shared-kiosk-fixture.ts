import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
/** A second, deliberately empty restaurant for switching shared-kiosk identities in a disposable E2E DB. */
export async function newKioskFixture(password: string) {
  const u = new URL(process.env.DATABASE_URL ?? '');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(u.protocol, 'mysql:');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname));
  assert.match(u.pathname, /^\/odeme_(e2e|team)_test(?:_[a-zA-Z0-9_]+)?$/);
  const [{ prisma }, { hashPassword }] = await Promise.all([
    import('../src/lib/prisma.js'),
    import('../src/auth/password.js'),
  ]);
  const username = 'test-kiosk-servis';
  const row = await prisma.restaurant.create({
    data: {
      name: 'İkinci Örnek Restoran',
      slug: 'kiosk-fixture-' + randomUUID().slice(0, 8),
      staffAccounts: {
        create: {
          username,
          displayName: 'Örnek Servis Görevlisi',
          role: 'WAITER',
          passwordHash: await hashPassword(password),
        },
      },
    },
    select: { id: true, slug: true },
  });
  return {
    slug: row.slug,
    username,
    async clean() {
      try {
        await prisma.restaurant.delete({ where: { id: row.id } });
      } finally {
        await prisma.$disconnect();
      }
    },
  };
}
