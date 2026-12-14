import { describe, expect, it } from 'vitest';
import { adminListAuditLogsQuerySchema, adminListUsersQuerySchema } from './admin.js';

const ID = '01890a5d-ac96-774b-bcce-b302099a8057';

describe('adminListAuditLogsQuerySchema', () => {
  it.each(['auth.login.failure', 'auth.', 'project.member.role_change', 'admin.'])(
    'accepts the action filter %s',
    (action) => {
      expect(adminListAuditLogsQuerySchema.safeParse({ action }).success).toBe(true);
    },
  );

  it.each([
    ['a LIKE wildcard', { action: 'auth.%' }],
    ['an upper-case action', { action: 'Auth.login' }],
    ['a resource id without its type', { resourceId: ID }],
    ['an empty time range', { from: '2026-01-02T00:00:00Z', to: '2026-01-01T00:00:00Z' }],
    ['a date without time', { from: '2026-01-01' }],
    ['an unknown filter', { ip: '127.0.0.1' }],
  ])('rejects %s', (_label, query) => {
    expect(adminListAuditLogsQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('adminListUsersQuerySchema', () => {
  it('parses filters', () => {
    expect(
      adminListUsersQuerySchema.parse({ q: ' ana ', role: 'admin', status: 'active' }),
    ).toEqual({ q: 'ana', role: 'admin', status: 'active', limit: 20 });
  });

  it('rejects unknown roles and filters', () => {
    expect(adminListUsersQuerySchema.safeParse({ role: 'root' }).success).toBe(false);
    expect(adminListUsersQuerySchema.safeParse({ passwordHash: 'x' }).success).toBe(false);
  });
});
