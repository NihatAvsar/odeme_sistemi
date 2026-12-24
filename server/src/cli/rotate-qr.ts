import '../config/load-env.js';
import { prisma } from '../lib/prisma.js';
import { createOpaqueToken } from '../auth/tokens.js';
async function main() {
  const [slug, code, confirm] = process.argv.slice(2);
  if (!slug || !code || confirm !== '--confirm')
    throw new Error('Kullanım: qr:rotate <restoran-slug> <masa-kodu> --confirm (önceki QR iptal olur).');
  const table = await prisma.table.findFirstOrThrow({
    where: { restaurant: { slug }, code },
    select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    await tx.table.update({ where: { id: table.id }, data: { qrToken: createOpaqueToken() } });
    await tx.tableGuestSession.deleteMany({ where: { tableSession: { tableId: table.id } } });
  });
  console.info(
    'Masa %s: önceki QR ve ziyaret erişimleri iptal edildi. Yeni QR kodunu personel panelinden yazdırın.',
    code,
  );
}
main()
  .catch((err) => {
    console.error(
      err instanceof Error &&
        ['Kullanım:', 'Rol ve görünen ad gerekli.', 'Parola en az'].some((prefix) =>
          err.message.startsWith(prefix),
        )
        ? err.message
        : 'QR yenilenemedi.',
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
