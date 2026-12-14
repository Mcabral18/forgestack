import { describe, expect, it } from 'vitest';
import {
  confirmEmailChangeBodySchema,
  requestEmailChangeBodySchema,
  updateProfileBodySchema,
} from './auth.js';
import { listNotificationsQuerySchema, notificationSchema } from './notifications.js';

const ID = '01890a5d-ac96-774b-bcce-b302099a8057';

describe('notification schemas', () => {
  it('parses the unread filter from the query string', () => {
    expect(listNotificationsQuerySchema.parse({ unread: 'true' })).toEqual({
      limit: 20,
      unread: true,
    });
    expect(listNotificationsQuerySchema.safeParse({ unread: 'yes' }).success).toBe(false);
  });

  it('ties the data shape to the type', () => {
    const base = { id: ID, readAt: null, createdAt: '2026-06-01T10:00:00.000Z' };
    const memberAdded = {
      projectId: ID,
      projectName: 'P',
      role: 'viewer',
      actorName: 'A',
    };
    expect(
      notificationSchema.safeParse({ ...base, type: 'project.member_added', data: memberAdded })
        .success,
    ).toBe(true);
    expect(
      notificationSchema.safeParse({ ...base, type: 'task.assigned', data: memberAdded }).success,
    ).toBe(false);
  });
});

describe('account schemas', () => {
  it('normalizes the new email address', () => {
    expect(requestEmailChangeBodySchema.parse({ newEmail: ' Ana@Example.COM ' })).toEqual({
      newEmail: 'ana@example.com',
    });
  });

  it.each([
    [updateProfileBodySchema, { displayName: 'x', email: 'a@b.c' }],
    [requestEmailChangeBodySchema, { newEmail: 'a@b.c', userId: ID }],
    [confirmEmailChangeBodySchema, { token: 'a'.repeat(43), newEmail: 'a@b.c' }],
    [confirmEmailChangeBodySchema, { token: 'too-short' }],
  ] as const)('rejects unknown fields and bad tokens (%#)', (schema, body) => {
    expect(schema.safeParse(body).success).toBe(false);
  });
});
