import { describe, expect, it } from 'vitest';
import { AppError } from '../../shared/app-error.js';
import { checkPasswordPolicy, createPasswordHasher } from './password.js';

// Weak parameters keep tests fast. Production uses the benchmarked config (STACK.md §11.4).
const fast = { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 2 };

describe('checkPasswordPolicy', () => {
  it.each([
    ['short', 'too_short'],
    ['a'.repeat(129), 'too_long'],
    ['correct horse battery staple', null],
    ['ÉléphantRose🐘42', null],
  ])('%s → %s', (password, expected) => {
    expect(checkPasswordPolicy(password)).toBe(expected);
  });

  it('counts code points, not UTF-16 units', () => {
    // 11 emoji = 22 UTF-16 units but only 11 characters.
    expect(checkPasswordPolicy('🐘'.repeat(11))).toBe('too_short');
    expect(checkPasswordPolicy('🐘'.repeat(12))).toBeNull();
  });

  it('rejects common passwords case-insensitively', () => {
    expect(checkPasswordPolicy('password1234')).toBe('too_common');
    expect(checkPasswordPolicy('PASSWORD1234')).toBe('too_common');
  });
});

describe('createPasswordHasher', () => {
  const hasher = createPasswordHasher(fast);

  it('produces an Argon2id PHC string that verifies', async () => {
    const hash = await hasher.hash('correct horse battery staple');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=1024,t=1,p=1\$/);
    await expect(hasher.verify(hash, 'correct horse battery staple')).resolves.toBe(true);
    await expect(hasher.verify(hash, 'wrong horse battery staple')).resolves.toBe(false);
  });

  it('salts every hash', async () => {
    const [a, b] = await Promise.all([
      hasher.hash('same password!'),
      hasher.hash('same password!'),
    ]);
    expect(a).not.toBe(b);
  });

  it('normalizes with NFKC before hashing', async () => {
    const hash = await hasher.hash('ｐａｓｓｗｏｒｄ１２３４５６'); // full-width characters
    await expect(hasher.verify(hash, 'password123456')).resolves.toBe(true);
  });

  it('returns false (does not throw) for a malformed hash', async () => {
    await expect(hasher.verify('not-a-phc-string', 'anything')).resolves.toBe(false);
  });

  it('runs a dummy verification for unknown accounts', async () => {
    await expect(hasher.verifyDummy('whatever password')).resolves.toBeUndefined();
  });

  it('flags hashes made with other parameters for rehash', async () => {
    const hash = await hasher.hash('correct horse battery staple');
    expect(hasher.needsRehash(hash)).toBe(false);
    const stronger = createPasswordHasher({ ...fast, memoryCost: 2048 });
    expect(stronger.needsRehash(hash)).toBe(true);
    expect(stronger.needsRehash('garbage')).toBe(true);
  });

  it('answers 503 instead of queueing without bound', async () => {
    const tiny = createPasswordHasher({ ...fast, maxConcurrency: 1 });
    // 1 running + 8 queued are accepted; the 10th is refused.
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => tiny.hash('correct horse battery staple')),
    );
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    const reason: unknown = rejected[0]?.reason;
    expect(reason).toBeInstanceOf(AppError);
    expect(reason).toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
  });
});
