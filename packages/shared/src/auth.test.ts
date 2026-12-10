import { describe, expect, it } from 'vitest';
import { hasAdminAccess, USER_ROLES } from './auth.js';

describe('hasAdminAccess', () => {
  it('is true for admin and super_admin only', () => {
    expect(USER_ROLES.filter((role) => hasAdminAccess(role))).toEqual(['admin', 'super_admin']);
  });
});
