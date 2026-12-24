import { STAFF_VIEW_HEADER, staffViewMatches } from '../auth/staff-view.js';
import type { NextFunction, Request, Response } from 'express';
import { resolveStaff, type StaffIdentity, type StaffRole } from '../auth/staff-session.js';
declare global {
  namespace Express {
    interface Request {
      staff?: StaffIdentity;
    }
  }
}
export function staffOf(req: Request): StaffIdentity {
  if (!req.staff) throw new Error('Staff context is missing');
  return req.staff;
}
export const requireAdminAuth = async (req: Request, res: Response, next: NextFunction) => {
  if (!req.staff) {
    const session = await resolveStaff(req.headers.cookie);
    if (!session) {
      res.status(401).json({
        code: 'STAFF_SESSION_REQUIRED',
        message: 'Personel oturumunuz yok veya süresi dolmuş.',
      });
      return;
    }
    req.staff = session.staff;
  }
  if (!staffViewMatches(req.get(STAFF_VIEW_HEADER), req.staff)) {
    res.status(409).json({
      code: 'STAFF_VIEW_CHANGED',
      message: 'Açık olan personel hesabı değişti. Güncel çalışma alanını kontrol edin.',
    });
    return;
  }
  next();
};
export function allowRoles(...roles: StaffRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.staff || !roles.includes(req.staff.role)) {
      res.status(403).json({
        code: 'STAFF_ROLE_DENIED',
        message: 'Bu işlem için yetkiniz yok.',
      });
      return;
    }
    next();
  };
}
