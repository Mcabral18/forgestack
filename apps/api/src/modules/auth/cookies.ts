import type { CookieSerializeOptions } from '@fastify/cookie';
import { SESSION_ABSOLUTE_LIFETIME_MS } from './sessions.js';

/**
 * STACK.md §11.2: `__Host-` in production (forces Secure, Path=/ and no Domain, so a sibling
 * subdomain cannot set or overwrite it). Plain name in development, which runs over HTTP.
 */
export function sessionCookieName(isProduction: boolean): string {
  return isProduction ? '__Host-fs_sid' : 'fs_sid';
}

export function sessionCookieOptions(isProduction: boolean): CookieSerializeOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(SESSION_ABSOLUTE_LIFETIME_MS / 1000),
  };
}

/** Same attributes, expired: browsers only delete a cookie whose attributes match. */
export function clearedSessionCookieOptions(isProduction: boolean): CookieSerializeOptions {
  return { ...sessionCookieOptions(isProduction), maxAge: 0 };
}
