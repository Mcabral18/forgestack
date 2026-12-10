import { describe, expect, it } from 'vitest';
import { checkPasswordPolicy } from '../auth/password.js';
import { generateInitialPassword } from './super-admin.js';

describe('generateInitialPassword', () => {
  it('returns a random 32-character password that meets the policy', () => {
    const a = generateInitialPassword();
    const b = generateInitialPassword();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
    expect(checkPasswordPolicy(a)).toBeNull();
  });
});
