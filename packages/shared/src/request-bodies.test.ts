import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  addMemberBodySchema,
  changeMemberRoleBodySchema,
  changePasswordBodySchema,
  confirmEmailChangeBodySchema,
  createProjectBodySchema,
  createTaskBodySchema,
  loginBodySchema,
  passwordResetConfirmBodySchema,
  passwordResetRequestBodySchema,
  projectVersionBodySchema,
  reauthenticateBodySchema,
  registerBodySchema,
  requestEmailChangeBodySchema,
  resendVerificationBodySchema,
  transferOwnershipBodySchema,
  updateProfileBodySchema,
  updateProjectBodySchema,
  updateTaskBodySchema,
  verifyEmailBodySchema,
} from './index.js';

const TOKEN = 'T'.repeat(43);
const ID = '01890000-0000-7000-8000-000000000001';
const PASSWORD = 'correct horse battery staple';

/**
 * Every request body the API accepts, with a minimal valid example. A new body schema must be
 * added here (the OpenAPI test in apps/api also checks that every body is strict).
 */
const BODIES: [string, z.ZodType, Record<string, unknown>][] = [
  [
    'register',
    registerBodySchema,
    { email: 'a@example.com', password: PASSWORD, displayName: 'A' },
  ],
  ['login', loginBodySchema, { email: 'a@example.com', password: PASSWORD }],
  ['verify email', verifyEmailBodySchema, { token: TOKEN }],
  ['resend verification', resendVerificationBodySchema, { email: 'a@example.com' }],
  ['password reset request', passwordResetRequestBodySchema, { email: 'a@example.com' }],
  ['password reset confirm', passwordResetConfirmBodySchema, { token: TOKEN, password: PASSWORD }],
  [
    'change password',
    changePasswordBodySchema,
    { currentPassword: PASSWORD, newPassword: PASSWORD },
  ],
  ['reauthenticate', reauthenticateBodySchema, { password: PASSWORD }],
  ['update profile', updateProfileBodySchema, { displayName: 'A' }],
  ['request email change', requestEmailChangeBodySchema, { newEmail: 'b@example.com' }],
  ['confirm email change', confirmEmailChangeBodySchema, { token: TOKEN }],
  ['create project', createProjectBodySchema, { name: 'P' }],
  ['update project', updateProjectBodySchema, { name: 'P', version: 1 }],
  ['archive / restore project', projectVersionBodySchema, { version: 1 }],
  ['transfer ownership', transferOwnershipBodySchema, { userId: ID }],
  ['add member', addMemberBodySchema, { email: 'a@example.com', role: 'member' }],
  ['change member role', changeMemberRoleBodySchema, { role: 'viewer' }],
  ['create task', createTaskBodySchema, { title: 'T' }],
  ['update task', updateTaskBodySchema, { title: 'T', version: 1 }],
];

/** Fields an attacker would try to set: privilege, ownership, identity and bookkeeping. */
const ATTACKS: Record<string, unknown>[] = [
  { role: 'super_admin' },
  { isAdmin: true },
  { id: ID },
  { userId: ID },
  { ownerId: ID },
  { projectId: ID },
  { createdBy: ID },
  { emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
  { status: 'active', version: 99, createdAt: '2026-01-01T00:00:00.000Z' },
];

describe('mass assignment: every request body is strict', () => {
  it.each(BODIES)('%s accepts its minimal valid body', (_name, schema, valid) => {
    expect(schema.safeParse(valid).success).toBe(true);
  });

  it.each(BODIES)('%s rejects fields it does not declare', (_name, schema, valid) => {
    for (const attack of ATTACKS) {
      // Fields the schema declares (like `role` on add member) are validated, not "extra".
      const extra = Object.fromEntries(
        Object.entries(attack).filter(([key]) => !(key in valid) && !declares(schema, key)),
      );
      if (Object.keys(extra).length === 0) continue;
      const result = schema.safeParse({ ...valid, ...extra });
      expect(result.success, `${JSON.stringify(extra)} was accepted`).toBe(false);
      expect(result.error?.issues.some((issue) => issue.code === 'unrecognized_keys')).toBe(true);
    }
  });
});

function declares(schema: z.ZodType, key: string): boolean {
  const shape = (schema as unknown as { shape?: Record<string, unknown> }).shape;
  return shape !== undefined && key in shape;
}
