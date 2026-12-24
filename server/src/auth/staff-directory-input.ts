import { z } from 'zod';
import { validLoginPassword, validNewPassword } from './password.js';

export const assignableRoles = ['CASHIER', 'WAITER', 'KITCHEN'] as const;
const role = z.enum(assignableRoles);
const ownerPassword = z.string().refine(validLoginPassword);
const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{1,63}$/);
export const listDirectoryQuery = z
  .object({
    after: username.optional(),
    status: z.enum(['active', 'disabled', 'all']).default('active'),
  })
  .strict();
export const createCoworker = z
  .object({
    username,
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine((v) => !/[\p{Cc}\p{Cf}]/u.test(v)),
    role,
    initialPassword: z.string().refine(validNewPassword),
    ownerPassword,
  })
  .strict()
  .refine((v) => v.initialPassword !== v.ownerPassword, 'Kişiye ayrı parola kullanın.');
export const changeCoworker = z.discriminatedUnion('action', [
  z.object({ action: z.literal('role'), role, expectedRole: role, ownerPassword }).strict(),
  z.object({ action: z.literal('disable'), expectedRole: role, ownerPassword }).strict(),
  z.object({ action: z.literal('revoke'), expectedRole: role, ownerPassword }).strict(),
]);
export const coworkerParams = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict();
