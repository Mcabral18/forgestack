import { z } from 'zod';
import { successResponseSchema } from './envelope.js';

/** STACK.md §11.4. The API re-checks length in code points and the common-password list. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const DISPLAY_NAME_MAX_LENGTH = 100;
export const EMAIL_MAX_LENGTH = 254;

/** Lower-cased and trimmed, so the same address always maps to the same account. */
export const emailSchema = z.string().trim().toLowerCase().max(EMAIL_MAX_LENGTH).pipe(z.email());

/**
 * Raw password input. The hard upper bound (in UTF-16 units) stops oversized input before any
 * hashing; the precise 12–128 code-point rule is applied by the API after NFKC normalization.
 */
export const passwordInputSchema = z
  .string()
  .min(1)
  .max(PASSWORD_MAX_LENGTH * 2);

/** 32 random bytes, base64url: always 43 characters. */
export const emailTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const registerBodySchema = z
  .object({
    email: emailSchema,
    password: passwordInputSchema,
    displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH),
  })
  .strict();
export type RegisterBody = z.infer<typeof registerBodySchema>;

export const loginBodySchema = z
  .object({ email: emailSchema, password: passwordInputSchema })
  .strict();
export type LoginBody = z.infer<typeof loginBodySchema>;

export const verifyEmailBodySchema = z.object({ token: emailTokenSchema }).strict();
export type VerifyEmailBody = z.infer<typeof verifyEmailBodySchema>;

export const resendVerificationBodySchema = z.object({ email: emailSchema }).strict();
export type ResendVerificationBody = z.infer<typeof resendVerificationBodySchema>;

/** Global roles. `super_admin` has every `admin` permission (more may come later). */
export const USER_ROLES = ['user', 'admin', 'super_admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Admin pages and endpoints: `admin` and `super_admin`. The API always re-checks. */
export function hasAdminAccess(role: UserRole): boolean {
  return role === 'admin' || role === 'super_admin';
}

export const sessionUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(USER_ROLES),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

/**
 * `GET /auth/session` and `POST /auth/login`. The SPA keeps `csrfToken` in memory only and sends
 * it as `X-CSRF-Token` on state-changing requests (STACK.md §11.3).
 */
export const sessionResponseSchema = successResponseSchema(
  z.object({ user: sessionUserSchema, csrfToken: z.string() }),
);
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

/** Identical body for existing and unknown emails (no account enumeration). */
export const acceptedResponseSchema = successResponseSchema(z.object({ message: z.string() }));
export type AcceptedResponse = z.infer<typeof acceptedResponseSchema>;

// --- Password reset, password change, step-up, sessions (Phase 2c) ---------------------------

export const passwordResetRequestBodySchema = z.object({ email: emailSchema }).strict();
export type PasswordResetRequestBody = z.infer<typeof passwordResetRequestBodySchema>;

export const passwordResetConfirmBodySchema = z
  .object({ token: emailTokenSchema, password: passwordInputSchema })
  .strict();
export type PasswordResetConfirmBody = z.infer<typeof passwordResetConfirmBodySchema>;

export const changePasswordBodySchema = z
  .object({ currentPassword: passwordInputSchema, newPassword: passwordInputSchema })
  .strict();
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;

/** Step-up: re-enter the password before a sensitive action (STACK.md §11.2). */
export const reauthenticateBodySchema = z.object({ password: passwordInputSchema }).strict();
export type ReauthenticateBody = z.infer<typeof reauthenticateBodySchema>;

/** One of the caller's own sessions. Never includes the token or its hash. */
export const sessionListItemSchema = z.object({
  id: z.uuid(),
  current: z.boolean(),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
});
export type SessionListItem = z.infer<typeof sessionListItemSchema>;

export const sessionListResponseSchema = successResponseSchema(
  z.object({ sessions: z.array(sessionListItemSchema) }),
);
export type SessionListResponse = z.infer<typeof sessionListResponseSchema>;

export const sessionIdParamsSchema = z.object({ id: z.uuid() }).strict();

export const revokedSessionsResponseSchema = successResponseSchema(
  z.object({ revoked: z.number().int().nonnegative() }),
);
export type RevokedSessionsResponse = z.infer<typeof revokedSessionsResponseSchema>;

// --- profile and email change (/me) --------------------------------------------------------

export const updateProfileBodySchema = z
  .object({ displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH) })
  .strict();
export type UpdateProfileBody = z.infer<typeof updateProfileBodySchema>;

export const profileResponseSchema = successResponseSchema(z.object({ user: sessionUserSchema }));

/** Needs a recent step-up. The answer is the same whether or not the address is taken. */
export const requestEmailChangeBodySchema = z.object({ newEmail: emailSchema }).strict();
export type RequestEmailChangeBody = z.infer<typeof requestEmailChangeBodySchema>;

/** The token from the link sent to the new address. */
export const confirmEmailChangeBodySchema = z.object({ token: emailTokenSchema }).strict();
export type ConfirmEmailChangeBody = z.infer<typeof confirmEmailChangeBodySchema>;
