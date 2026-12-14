import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@forgestack/shared';
import type { z } from 'zod';
import { ApiError } from '../../lib/api-client';

export type FieldErrors<TField extends string> = Partial<Record<TField, string>>;

const PASSWORD_ISSUES = {
  too_short: `Use at least ${String(PASSWORD_MIN_LENGTH)} characters.`,
  too_long: `Use at most ${String(PASSWORD_MAX_LENGTH)} characters.`,
  too_common: 'This password is too common. Choose a less predictable one.',
} as const;

function passwordIssueMessage(issue: string): string {
  return Object.hasOwn(PASSWORD_ISSUES, issue)
    ? PASSWORD_ISSUES[issue as keyof typeof PASSWORD_ISSUES]
    : 'This value is not valid.';
}

/** Field errors from a Zod `safeParse` failure (the same schemas the API uses). */
export function zodFieldErrors<TField extends string>(error: z.ZodError): FieldErrors<TField> {
  const result: FieldErrors<TField> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && !(field in result)) {
      result[field as TField] = issue.message;
    }
  }
  return result;
}

/**
 * Field errors from a `400 VALIDATION_FAILED` answer: the server re-checks the password policy
 * (code-point length and the common-password list). `details[].path` is like `body.password`.
 */
export function serverFieldErrors<TField extends string>(error: unknown): FieldErrors<TField> {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return {};
  const result: FieldErrors<TField> = {};
  for (const detail of error.details) {
    const field = detail.path.replace(/^body\./, '');
    result[field as TField] ??= passwordIssueMessage(detail.issue);
  }
  return result;
}

/** Length in code points, as the API counts it (an emoji is one character). */
export function codePointLength(value: string): number {
  let length = 0;
  for (const _ of value) length += 1;
  return length;
}

/**
 * Client-side checks for a new password and its confirmation. The server stays authoritative
 * (it also checks the common-password list).
 */
export function newPasswordErrors(
  password: string,
  confirmation: string,
): FieldErrors<'password' | 'confirmation'> {
  const errors: FieldErrors<'password' | 'confirmation'> = {};
  const length = codePointLength(password);
  if (length < PASSWORD_MIN_LENGTH) errors.password = PASSWORD_ISSUES.too_short;
  else if (length > PASSWORD_MAX_LENGTH) errors.password = PASSWORD_ISSUES.too_long;
  if (password !== confirmation) errors.confirmation = 'The passwords do not match.';
  return errors;
}
