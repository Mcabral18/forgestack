import { PROJECT_ROLES, type ProjectRole } from '@forgestack/shared';
import { describe, expect, it } from 'vitest';
import { can, canManageMember, type ProjectAction } from './policies.js';

/** The matrix from docs/ARCHITECTURE.md → Authorization model, written out in full. */
const EXPECTED: Record<ProjectAction, Record<ProjectRole, boolean>> = {
  'project.view': { owner: true, admin: true, member: true, viewer: true },
  'project.update': { owner: true, admin: true, member: false, viewer: false },
  'project.archive': { owner: true, admin: false, member: false, viewer: false },
  'project.delete': { owner: true, admin: false, member: false, viewer: false },
  'project.transfer': { owner: true, admin: false, member: false, viewer: false },
  'members.view': { owner: true, admin: true, member: true, viewer: true },
  'members.manage': { owner: true, admin: true, member: false, viewer: false },
  'task.create': { owner: true, admin: true, member: true, viewer: false },
  'task.update': { owner: true, admin: true, member: true, viewer: false },
  'task.delete.any': { owner: true, admin: true, member: false, viewer: false },
  'task.delete.own': { owner: true, admin: true, member: true, viewer: false },
};

describe('can', () => {
  const cases = Object.entries(EXPECTED).flatMap(([action, roles]) =>
    PROJECT_ROLES.map((role) => [action as ProjectAction, role, roles[role]] as const),
  );

  it.each(cases)('%s by %s → %s', (action, role, allowed) => {
    expect(can(role, action)).toBe(allowed);
  });
});

describe('canManageMember', () => {
  it.each([
    // [actor, target, newRole, allowed]
    ['owner', null, 'admin', true],
    ['owner', 'admin', 'viewer', true],
    ['owner', 'viewer', 'admin', true],
    ['admin', null, 'admin', true],
    ['admin', null, 'viewer', true],
    ['admin', 'admin', 'member', true],
    ['admin', 'member', 'admin', true],
    ['admin', 'viewer', undefined, true],
    ['owner', 'owner', 'admin', false], // ownership moves only by transfer
    ['owner', null, 'owner', false],
    ['admin', 'owner', undefined, false],
    ['admin', 'member', 'owner', false],
    ['member', null, 'viewer', false],
    ['member', 'viewer', undefined, false],
    ['viewer', null, 'viewer', false],
  ] as const)('%s acting on %s (→ %s): %s', (actor, target, newRole, allowed) => {
    expect(canManageMember(actor, target, newRole)).toBe(allowed);
  });
});
