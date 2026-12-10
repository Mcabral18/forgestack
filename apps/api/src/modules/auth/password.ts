import argon2 from 'argon2';
import type { Argon2Config } from '../../config/env.js';
import { AppError } from '../../shared/app-error.js';
import { generateToken } from '../../shared/crypto.js';
import { createSemaphore, SemaphoreQueueFullError } from '../../shared/semaphore.js';
import { COMMON_PASSWORDS } from './common-passwords.js';

/** STACK.md §11.4: 12–128 characters after NFKC normalization, no composition rules. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordPolicyViolation = 'too_short' | 'too_long' | 'too_common';

/** NFKC so visually identical inputs (e.g. full-width digits) hash identically. */
export function normalizePassword(password: string): string {
  return password.normalize('NFKC');
}

/** Unicode code points (an emoji counts as one character, not two UTF-16 units). */
export function countCodePoints(value: string): number {
  let count = 0;
  for (const _codePoint of value) count++;
  return count;
}

/** Length is counted in code points, after NFKC normalization. */
export function checkPasswordPolicy(password: string): PasswordPolicyViolation | null {
  const normalized = normalizePassword(password);
  const length = countCodePoints(normalized);
  if (length < PASSWORD_MIN_LENGTH) return 'too_short';
  if (length > PASSWORD_MAX_LENGTH) return 'too_long';
  if (COMMON_PASSWORDS.has(normalized.toLowerCase())) return 'too_common';
  return null;
}

export type PasswordHasher = {
  hash: (password: string) => Promise<string>;
  /** False for a wrong password or a malformed hash; never throws for bad input. */
  verify: (hash: string, password: string) => Promise<boolean>;
  /**
   * Spends the same work as `verify` against a fixed dummy hash. Call it when the account does
   * not exist, so response time does not reveal whether an email is registered.
   */
  verifyDummy: (password: string) => Promise<void>;
  /** True when the stored hash uses weaker parameters than the current config. */
  needsRehash: (hash: string) => boolean;
};

/** Queued operations beyond this many per slot are refused with 503 (bounded memory). */
const QUEUE_PER_SLOT = 8;

export function createPasswordHasher(config: Argon2Config): PasswordHasher {
  const options = {
    type: argon2.argon2id,
    memoryCost: config.memoryCost,
    timeCost: config.timeCost,
    parallelism: config.parallelism,
  } as const;
  const semaphore = createSemaphore(config.maxConcurrency, config.maxConcurrency * QUEUE_PER_SLOT);
  let dummyHash: Promise<string> | undefined;

  async function limited<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await semaphore.run(task);
    } catch (error) {
      if (error instanceof SemaphoreQueueFullError) {
        throw new AppError('SERVICE_UNAVAILABLE', 503, 'Service temporarily unavailable');
      }
      throw error;
    }
  }

  async function verify(hash: string, password: string): Promise<boolean> {
    return limited(async () => {
      try {
        return await argon2.verify(hash, normalizePassword(password));
      } catch {
        return false;
      }
    });
  }

  return {
    hash(password) {
      return limited(() => argon2.hash(normalizePassword(password), options));
    },
    verify,
    async verifyDummy(password) {
      // Computed once, lazily, with the current parameters so the work matches a real verify.
      // Random input, generated per process: no fixed string in the code, and the hash can never
      // match a real password.
      dummyHash ??= limited(() => argon2.hash(generateToken(), options));
      await verify(await dummyHash, password);
    },
    needsRehash(hash) {
      try {
        return argon2.needsRehash(hash, {
          memoryCost: config.memoryCost,
          timeCost: config.timeCost,
          parallelism: config.parallelism,
        });
      } catch {
        return true;
      }
    },
  };
}
