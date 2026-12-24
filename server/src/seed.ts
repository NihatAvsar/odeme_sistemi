import './config/load-env.js';
import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from './lib/prisma.js';

// Never erase data to make a demo. A second run leaves the existing restaurant, receipts,
// random QR tokens, staff and sessions untouched. A conflicting fixture ID rolls back the transaction.
async function seed(tx: Prisma.TransactionClient) {
  const existing = await tx.restaurant.findUnique({ where: { id: 'restaurant-demo' } });
  if (existing) {
    if (existing.slug !== 'demo-restaurant') throw new Error('Demo ID is already in use. No rows changed.');
    const table = await tx.table.findUnique({ where: { restaurantId_code: { restaurantId: existing.id, code: '12' } } });
    if (!table) throw new Error('Existing demo has no table 12. No rows changed.');
    return { created: false, token: table.qrToken };
  }

  const restaurant = await tx.restaurant.create({
    data: {
      id: 'restaurant-demo',
      name: 'Demo Restoran',
      slug: 'demo-restaurant',
    },
  });

  const tables = await Promise.all(
    Array.from({ length: 12 }, (_, index) => {
      const code = String(index + 1);
      return tx.table.create({
        data: {
          id: `table-${code}`,
          restaurantId: restaurant.id,
          code,
          name: `Masa ${code}`,
          qrToken: randomBytes(32).toString('base64url'),
          status: code === '12' ? 'OCCUPIED' : 'AVAILABLE',
          capacity: 4,
        },
      });
    }),
  );

  const table = tables[11];

  const category = await tx.menuCategory.create({
    data: {
      id: 'category-main',
      restaurantId: restaurant.id,
      name: 'Ana Yemekler',
      sortOrder: 1,
    },
  });

  const lahmacun = await tx.menuItem.create({
    data: {
      id: 'menu-lahmacun',
      restaurantId: restaurant.id,
      categoryId: category.id,
      name: 'Lahmacun',
      price: 65,
      currency: 'TRY',
    },
  });

  const ayran = await tx.menuItem.create({
    data: {
      id: 'menu-ayran',
      restaurantId: restaurant.id,
      categoryId: category.id,
      name: 'Ayran',
      price: 20,
      currency: 'TRY',
    },
  });

  const kunefe = await tx.menuItem.create({
    data: {
      id: 'menu-kunefe',
      restaurantId: restaurant.id,
      categoryId: category.id,
      name: 'Künefe',
      price: 95,
      currency: 'TRY',
    },
  });

  const session = await tx.tableSession.create({
    data: {
      id: 'session-demo-1',
      restaurantId: restaurant.id,
      tableId: table.id,
      status: 'OPEN',
    },
  });

  const subtotal = 65 * 2 + 20 * 3 + 95;
  const total = subtotal;

  await tx.order.create({
    data: {
      id: 'demo-order-1',
      restaurantId: restaurant.id,
      sessionId: session.id,
      status: 'OPEN',
      subtotal,
      serviceFee: 0,
      total,
      remaining: total,
      paidTotal: 0,
      items: {
        create: [
          {
            id: 'orderitem-1',
            menuItemId: lahmacun.id,
            nameSnapshot: lahmacun.name,
            unitPriceSnapshot: 65,
            quantity: 2,
            lineTotal: 130,
          },
          {
            id: 'orderitem-2',
            menuItemId: ayran.id,
            nameSnapshot: ayran.name,
            unitPriceSnapshot: 20,
            quantity: 3,
            lineTotal: 60,
          },
          {
            id: 'orderitem-3',
            menuItemId: kunefe.id,
            nameSnapshot: kunefe.name,
            unitPriceSnapshot: 95,
            quantity: 1,
            lineTotal: 95,
          },
        ],
      },
    },
  });

  return { created: true, token: table.qrToken };
}

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (process.env.NODE_ENV === 'production' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('Demo seed is only allowed for a non-production loopback database.');
  }
  const result = await prisma.$transaction(seed);
  console.log(result.created ? 'Demo hazır. Adisyon: demo-order-1.' : 'Demo zaten var. Hiçbir kayıt değiştirilmedi.');
  if (/^[A-Za-z0-9_-]{43}$/.test(result.token)) {
    console.log('Masa 12 bağlantısı: Personel paneli → Masalar → Masa 12 → Müşteri Ekranını Aç. QR anahtarı konsola yazılmaz.');
  } else {
    console.log('Masa 12 eski QR biçimini kullanıyor. Açmadan önce güvenli QR yenileme aracını kullanın.');
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Demo seed failed');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
