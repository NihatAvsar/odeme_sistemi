import { runPeriodic } from "../lib/lifecycle.js";
import { prisma } from "../lib/prisma.js";
import { log } from "../lib/logger.js";
export async function purgeExpiredSessions(now = new Date()) {
  const [staff, guest] = await prisma.$transaction([
    prisma.staffSession.deleteMany({ where: { expiresAt: { lte: now } } }),
    prisma.tableGuestSession.deleteMany({ where: { expiresAt: { lte: now } } }),
  ]);
  return { staff: staff.count, guest: guest.count };
}
export function startSessionCleanup() {
  return runPeriodic(
    60 * 60 * 1000,
    () => purgeExpiredSessions(),
    () => log("warn", "Expired session cleanup deferred"),
  );
}
