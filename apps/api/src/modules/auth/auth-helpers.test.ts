import { describe, expect, it } from 'vitest';
import { generateToken } from '../../shared/crypto.js';
import { clearedSessionCookieOptions, sessionCookieName, sessionCookieOptions } from './cookies.js';
import { emailLink } from './emails.js';
import { deriveCsrfToken } from './sessions.js';

describe('deriveCsrfToken', () => {
  it('is stable for a session and different across sessions', () => {
    const a = generateToken();
    const b = generateToken();
    expect(deriveCsrfToken(a)).toBe(deriveCsrfToken(a));
    expect(deriveCsrfToken(a)).not.toBe(deriveCsrfToken(b));
    expect(deriveCsrfToken(a)).not.toContain(a);
    expect(deriveCsrfToken(a)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('session cookie', () => {
  it('uses the __Host- prefix and Secure in production', () => {
    expect(sessionCookieName(true)).toBe('__Host-fs_sid');
    expect(sessionCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });
  });

  it('uses a plain name without Secure in development (HTTP)', () => {
    expect(sessionCookieName(false)).toBe('fs_sid');
    expect(sessionCookieOptions(false)).toMatchObject({ httpOnly: true, secure: false });
  });

  it('clears with the same attributes and Max-Age=0', () => {
    expect(clearedSessionCookieOptions(true)).toMatchObject({ path: '/', secure: true, maxAge: 0 });
  });
});

describe('emailLink', () => {
  it('puts the token in the fragment, which browsers never send to servers', () => {
    const link = emailLink('https://app.example', '/verify-email', 'abc_DEF-123');
    expect(link).toBe('https://app.example/verify-email#token=abc_DEF-123');
    expect(new URL(link).search).toBe('');
  });

  it.each(['//evil.example/x', 'https://evil.example/x', 'x'])(
    'refuses %s: links always point at APP_ORIGIN',
    (path) => {
      expect(() => emailLink('https://app.example', path, 't')).toThrow('Invalid link path');
    },
  );
});
