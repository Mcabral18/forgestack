import type { FastifyInstance, HTTPMethods, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Db } from '../../src/infrastructure/database/client.js';
import { deriveCsrfToken } from '../../src/modules/auth/index.js';
import { createPasswordHasher } from '../../src/modules/auth/password.js';
import { createUser, markEmailVerified } from '../../src/modules/users/index.js';

export const TEST_PASSWORD = 'correct horse battery staple';

export type TestUser = { id: string; email: string; cookie: string };

/**
 * Signed-in test users without the email round trip: the user is inserted verified, then logs
 * in through the API like the SPA would.
 */
export function createSessionClient(deps: { app: FastifyInstance; db: Db; now: () => Date }) {
  const hasher = createPasswordHasher({
    memoryCost: 1024,
    timeCost: 1,
    parallelism: 1,
    maxConcurrency: 2,
  });

  async function login(email: string, password = TEST_PASSWORD): Promise<string> {
    const res = await deps.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === 'fs_sid')?.value;
    if (!cookie) throw new Error('no session cookie');
    return cookie;
  }

  return {
    login,

    signUp: async (displayName: string): Promise<TestUser> => {
      const email = `u-${randomUUID()}@example.com`;
      const id = await createUser(deps.db, {
        email,
        passwordHash: await hasher.hash(TEST_PASSWORD),
        displayName,
        now: deps.now(),
      });
      if (!id) throw new Error('user not created');
      await markEmailVerified(deps.db, id, deps.now());
      return { id, email, cookie: await login(email) };
    },

    /** A request with the session cookie and the CSRF token, as the SPA sends it. */
    call: (
      user: TestUser | null,
      method: HTTPMethods,
      url: string,
      payload?: object,
    ): Promise<LightMyRequestResponse> => {
      return deps.app.inject({
        method,
        url: `/api/v1${url}`,
        ...(payload ? { payload } : {}),
        ...(user
          ? {
              cookies: { fs_sid: user.cookie },
              headers: { 'x-csrf-token': deriveCsrfToken(user.cookie) },
            }
          : {}),
      });
    },
  };
}

export const errorCode = (res: LightMyRequestResponse): string | undefined =>
  res.json<{ error?: { code: string } }>().error?.code;
