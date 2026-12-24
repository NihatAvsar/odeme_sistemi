import { Router, type ErrorRequestHandler } from 'express';
import { allowRoles, staffOf } from '../middleware/admin-auth.js';
import { validate } from '../middleware/validate.js';
import { createRateLimit } from '../middleware/rate-limit.js';
import {
  changeCoworker,
  coworkerParams,
  createCoworker,
  listDirectoryQuery,
} from '../auth/staff-directory-input.js';
import { addStaff, DirectoryError, listStaff, updateStaff } from '../auth/staff-directory.js';

export const staffDirectoryRouter = Router();
staffDirectoryRouter.use(allowRoles('OWNER'));
const limit = createRateLimit({ name: 'staff_management_changes', windowMs: 60_000, max: 10 });
staffDirectoryRouter.get('/', validate({ query: listDirectoryQuery }), async (req, res) => {
  res.json(await listStaff(staffOf(req), listDirectoryQuery.parse(req.query)));
});
staffDirectoryRouter.post('/', validate({ body: createCoworker }), limit, async (req, res) => {
  const person = await addStaff(staffOf(req), req.headers.cookie, createCoworker.parse(req.body));
  res.status(201).json({ person });
});
staffDirectoryRouter.post(
  '/:id/access',
  validate({ params: coworkerParams, body: changeCoworker }),
  limit,
  async (req, res) => {
    res.json(
      await updateStaff(
        staffOf(req),
        req.headers.cookie,
        String(req.params.id),
        changeCoworker.parse(req.body),
      ),
    );
  },
);
const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof DirectoryError) {
    res.status(err.status).json({ code: err.code, message: err.message });
    return;
  }
  next(err);
};
staffDirectoryRouter.use(errorHandler);
