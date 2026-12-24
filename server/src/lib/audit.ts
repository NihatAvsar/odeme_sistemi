import type { RequestWithId } from './logger.js';
import { prisma } from './prisma.js';
import { createAuditLogger } from '../services/audit.service.js';

export const writeAuditLog = createAuditLogger(prisma);

export function getAuditRequestContext(req: RequestWithId) {
  return {
    ...(req.staff ? { actorId: req.staff.id } : {}),
    requestId:req.requestId,
  };
}
