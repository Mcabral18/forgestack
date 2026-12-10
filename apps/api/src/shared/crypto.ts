import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 32 random bytes (256 bits), base64url. Used for session, CSRF, verification and reset tokens. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 digest. Tokens are stored only as this hash (docs/SECURITY.md → Token handling). */
export function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Constant-time comparison of a presented token with a stored SHA-256 hash. */
export function tokenMatchesHash(token: string, storedHash: Buffer): boolean {
  const presented = sha256(token);
  return presented.length === storedHash.length && timingSafeEqual(presented, storedHash);
}
