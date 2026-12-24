import '../config/load-env.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { prisma } from '../lib/prisma.js';
import { staffRoles, type StaffRole } from '../auth/staff-session.js';
const usage =
  'Kullanım: staff create <restoran-slug> <kullanıcı> <OWNER|CASHIER|WAITER|KITCHEN> <ad> veya staff disable/reset-password/reactivate <restoran-slug> <kullanıcı>';
async function main() {
  const [command, slug, login, role, displayName, ...extra] = process.argv.slice(2);
  const username = login?.trim().toLowerCase();
  if (
    !slug ||
    !username ||
    !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(username) ||
    extra.length ||
    !['create', 'disable', 'reset-password', 'reactivate'].includes(command) ||
    (command !== 'create' && (role || displayName))
  )
    throw new Error(usage);
  const restaurant = await prisma.restaurant.findUniqueOrThrow({ where: { slug }, select: { id: true } });
  const where = { restaurantId_username: { restaurantId: restaurant.id, username } };
  const passwordHash = command === 'disable' ? undefined : await hashPassword(process.env.STAFF_PASSWORD ?? '');
  if (command === 'create') {
    if (
      !staffRoles.includes(role as StaffRole) ||
      !displayName?.trim() ||
      displayName.length > 120 ||
      /[\p{Cc}\p{Cf}]/u.test(displayName)
    )
      throw new Error('Rol ve görünen ad gerekli.');
    await prisma.$transaction(async (tx) => {
      const staff = await tx.staffAccount.create({
        data: {
          restaurantId: restaurant.id,
          username,
          displayName: displayName.trim(),
          role: role as StaffRole,
          passwordHash: passwordHash!,
        },
        select: { id: true, role: true },
      });
      await tx.auditLog.create({
        data: {
          restaurantId: restaurant.id,
          entityType: 'StaffAccount',
          entityId: staff.id,
          action: 'staff.create',
          payload: { source: 'trusted_cli', role: staff.role },
        },
      });
    });
  } else {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM staff_accounts WHERE restaurantId = ${restaurant.id} AND username = ${username} FOR UPDATE`;
      if (!rows.length) throw new Error('Personel kaydı bulunamadı.');
      const former = await tx.staffAccount.findUniqueOrThrow({
        where,
        select: { id: true, isActive: true, passwordHash: true },
      });
      if (command === 'reactivate' && former.isActive)
        throw new Error('Yalnızca kapalı hesap yeni parola ile açılabilir.');
      if (
        command === 'reactivate' &&
        (await verifyPassword(process.env.STAFF_PASSWORD ?? '', former.passwordHash))
      )
        throw new Error('Yeniden açarken mevcut personel parolasından farklı bir parola kullanın.');
      await tx.staffAccount.update({
        where: { id: former.id },
        data:
          command === 'disable'
            ? { isActive: false }
            : { passwordHash, ...(command === 'reactivate' ? { isActive: true } : {}) },
      });
      const removed = await tx.staffSession.deleteMany({ where: { staffId: former.id } });
      await tx.auditLog.create({
        data: {
          restaurantId: restaurant.id,
          entityType: 'StaffAccount',
          entityId: former.id,
          action: 'staff.' + command.replace('-', '_'),
          payload: { source: 'trusted_cli', removedSessions: removed.count },
        },
      });
    });
  }
  console.info('Personel işlemi tamamlandı: %s / %s', slug, username);
}
main()
  .catch((err) => {
    const publicMessages = [
      usage,
      'Rol ve görünen ad gerekli.',
      'Personel kaydı bulunamadı.',
      'Yalnızca kapalı hesap yeni parola ile açılabilir.',
      'Yeniden açarken mevcut personel parolasından farklı bir parola kullanın.',
      'Parola en az',
    ];
    console.error(
      err instanceof Error && publicMessages.some((prefix) => err.message.startsWith(prefix))
        ? err.message
        : 'İşlem tamamlanamadı. Restoranı, kullanıcıyı ve bağlantıyı kontrol edin.',
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
