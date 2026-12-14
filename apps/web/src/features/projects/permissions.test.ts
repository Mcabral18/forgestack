import { describe, expect, it } from 'vitest';
import { canManageMember, grantableRoles } from './permissions';

describe('project UI permissions (mirror the API policies)', () => {
  it('never offers the owner role and never above your own', () => {
    expect(grantableRoles('owner')).toEqual(['admin', 'member', 'viewer']);
    expect(grantableRoles('admin')).toEqual(['admin', 'member', 'viewer']);
    expect(grantableRoles('member')).toEqual(['member', 'viewer']);
  });

  it('lets owners and admins manage members up to their own role, never the owner', () => {
    expect(canManageMember('owner', 'admin')).toBe(true);
    expect(canManageMember('admin', 'admin')).toBe(true);
    expect(canManageMember('admin', 'owner')).toBe(false);
    expect(canManageMember('owner', 'owner')).toBe(false);
    expect(canManageMember('member', 'viewer')).toBe(false);
    expect(canManageMember('viewer', 'viewer')).toBe(false);
  });
});
