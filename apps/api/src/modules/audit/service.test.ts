import { describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import { recordAuditEvent } from './service.js';

function fakeExecutor() {
  const values = vi.fn(() => Promise.resolve());
  const executor = { insert: vi.fn(() => ({ values })) } as unknown as DbExecutor;
  return { executor, values };
}

describe('recordAuditEvent', () => {
  it('writes the event with nulls for omitted fields', async () => {
    const { executor, values } = fakeExecutor();
    await recordAuditEvent(executor, { action: 'auth.logout', actorId: 'u1' });
    expect(values).toHaveBeenCalledWith({
      action: 'auth.logout',
      actorId: 'u1',
      resourceType: null,
      resourceId: null,
      metadata: {},
      ip: null,
      requestId: null,
    });
  });

  it.each([
    [{ password: 'x' }],
    [{ newPassword: 'x' }],
    [{ resetToken: 'x' }],
    [{ nested: { tokenHash: 'x' } }],
    [{ csrf: 'x' }],
  ])('refuses secret-looking metadata %j', async (metadata) => {
    const { executor, values } = fakeExecutor();
    await expect(
      recordAuditEvent(executor, { action: 'auth.login.failure', metadata }),
    ).rejects.toThrow(/must not contain/);
    expect(values).not.toHaveBeenCalled();
  });
});
