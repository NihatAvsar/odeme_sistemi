import { Router } from 'express';
import { z } from 'zod';
import { changeOwnPassword, issueStaffLogin, revokeStaff } from '../auth/staff-session.js';
import { cookieOptions, STAFF_COOKIE } from '../auth/tokens.js';
import { requireAdminAuth, staffOf } from '../middleware/admin-auth.js';
import { createRateLimit } from '../middleware/rate-limit.js';
import { validate } from '../middleware/validate.js';
import { STAFF_VIEW_HEADER } from '../auth/staff-view.js';
import { validLoginPassword, validNewPassword } from '../auth/password.js';
const loginBody = z
  .object({
    restaurantSlug: z.string().trim().toLowerCase().min(1).max(120),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
    password: z.string().refine(validLoginPassword),
  })
  .strict();
const limit = createRateLimit({
  name: 'staff_login',
  windowMs: 60_000,
  max: 10,
});
export const staffRouter = Router();
staffRouter.post('/login', limit, validate({ body: loginBody }), async (req, res) => {
  const { restaurantSlug, username, password } = loginBody.parse(req.body);
  const issued = await issueStaffLogin(restaurantSlug, username, password, req.headers.cookie);
  if (!issued) {
    res.status(401).json({
      code: 'INVALID_LOGIN',
      message: 'Restoran, kullanıcı adı veya parola hatalı.',
    });
    return;
  }
  res
    .cookie(STAFF_COOKIE, issued.token, {
      ...cookieOptions('staff'),
      expires: issued.expiresAt,
    })
    .json({ staff: issued.staff });
});
staffRouter.get('/session', requireAdminAuth, (req, res) => res.json({ staff: staffOf(req) }));
staffRouter.post(
  '/logout',
  (req, res, next) => (req.get(STAFF_VIEW_HEADER) !== undefined ? requireAdminAuth(req, res, next) : next()),
  async (req, res) => {
    await revokeStaff(req.headers.cookie);
    res.clearCookie(STAFF_COOKIE, cookieOptions('staff')).json({ ok: true });
  },
);

const passwordChangeBody = z
  .object({
    currentPassword: z.string().refine(validLoginPassword),
    nextPassword: z.string().refine(validNewPassword),
  })
  .strict()
  .refine((v) => v.currentPassword !== v.nextPassword);
const changeLimit = createRateLimit({
  name: 'staff_password_change',
  windowMs: 60_000,
  max: 6,
});
staffRouter.post(
  '/password',
  requireAdminAuth,
  changeLimit,
  validate({ body: passwordChangeBody }),
  async (req, res) => {
    const { currentPassword, nextPassword } = passwordChangeBody.parse(req.body);
    if (!(await changeOwnPassword(staffOf(req), req.headers.cookie, currentPassword, nextPassword))) {
      res.status(403).json({
        code: 'PASSWORD_CHANGE_DENIED',
        message: 'Mevcut parola veya oturum doğrulanamadı.',
      });
      return;
    }
    res.clearCookie(STAFF_COOKIE, cookieOptions('staff')).json({ ok: true });
  },
);
