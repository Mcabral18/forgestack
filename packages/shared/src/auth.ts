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

export const registerBodySchema = z.object({
  email: emailSchema,
  password: passwordInputSchema,
  displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH),
});
export type RegisterBody = z.infer<typeof registerBodySchema>;

export const loginBodySchema = z.object({
  email: emailSchema,
  password: passwordInputSchema,
});
export type LoginBody = z.infer<typeof loginBodySchema>;

export const verifyEmailBodySchema = z.object({ token: emailTokenSchema });
export type VerifyEmailBody = z.infer<typeof verifyEmailBodySchema>;

export const resendVerificationBodySchema = z.object({ email: emailSchema });
export type ResendVerificationBody = z.infer<typeof resendVerificationBodySchema>;

export const USER_ROLES = ['user', 'admin'] as const;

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
