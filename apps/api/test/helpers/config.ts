import type { Config } from '../../src/config/env.js';

/** A valid config for tests that never touch real infrastructure. */
export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    nodeEnv: 'test',
    isProduction: false,
    host: '127.0.0.1',
    port: 0,
    logLevel: 'silent',
    appOrigin: 'http://localhost:5173',
    databaseUrl: 'postgres://user:pass@127.0.0.1:1/forgestack',
    dbPoolMax: 2,
    redisUrl: 'redis://user:pass@127.0.0.1:1/0',
    trustProxy: false,
    enableApiDocs: false,
    email: null,
    outboxWorkerInProcess: false,
    // Deliberately weak parameters: fast tests. Never use outside tests.
    argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1, maxConcurrency: 2 },
    ...overrides,
  };
}
