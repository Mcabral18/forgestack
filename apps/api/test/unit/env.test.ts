import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const validEnv = {
  APP_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgres://forgestack_app:s3cret-db@127.0.0.1:5432/forgestack',
  REDIS_URL: 'redis://forgestack:s3cret-redis@127.0.0.1:6379/0',
};

describe('loadConfig', () => {
  it('parses a valid environment and applies defaults', () => {
    const config = loadConfig(validEnv);
    expect(config).toMatchObject({
      nodeEnv: 'development',
      host: '127.0.0.1',
      port: 3000,
      dbPoolMax: 10,
      trustProxy: false,
      enableApiDocs: true,
      appOrigin: 'http://localhost:5173',
    });
  });

  it('disables API docs by default in production', () => {
    expect(loadConfig({ ...validEnv, NODE_ENV: 'production' }).enableApiDocs).toBe(false);
  });

  it('splits TRUST_PROXY into a list', () => {
    expect(loadConfig({ ...validEnv, TRUST_PROXY: '10.0.0.1, 10.0.1.0/24' }).trustProxy).toEqual([
      '10.0.0.1',
      '10.0.1.0/24',
    ]);
  });

  it('reads a small TRUST_PROXY number as a hop count', () => {
    expect(loadConfig({ ...validEnv, TRUST_PROXY: '2' }).trustProxy).toBe(2);
  });

  it('refuses TRUST_PROXY=true', () => {
    expect(() => loadConfig({ ...validEnv, TRUST_PROXY: 'true' })).toThrow(ConfigError);
  });

  it('reports missing variables by name', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({});
    } catch (error) {
      const issues = (error as ConfigError).issues;
      expect(issues).toContain('DATABASE_URL: is required');
      expect(issues).toContain('REDIS_URL: is required');
      expect(issues).toContain('APP_ORIGIN: is required');
    }
  });

  describe('email and outbox worker', () => {
    const smtp = { SMTP_HOST: 'smtp.example.com', EMAIL_FROM: 'ForgeStack <no-reply@example.com>' };

    it('leaves email unconfigured when SMTP_HOST is absent', () => {
      const config = loadConfig(validEnv);
      expect(config.email).toBeNull();
      expect(config.outboxWorkerInProcess).toBe(false);
    });

    it('builds the SMTP config with credentials and STARTTLS required in production', () => {
      const config = loadConfig({
        ...validEnv,
        ...smtp,
        NODE_ENV: 'production',
        SMTP_USER: 'user',
        SMTP_PASSWORD: 'smtp-secret',
      });
      expect(config.email).toEqual({
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        requireTls: true,
        auth: { user: 'user', pass: 'smtp-secret' },
        from: 'ForgeStack <no-reply@example.com>',
      });
    });

    it('does not require TLS for the local Mailpit in development', () => {
      const config = loadConfig({ ...validEnv, ...smtp, SMTP_PORT: '1025' });
      expect(config.email).toMatchObject({ port: 1025, requireTls: false, auth: undefined });
    });

    it.each([
      [{ SMTP_HOST: 'smtp.example.com' }, 'EMAIL_FROM: is required when SMTP_HOST is set'],
      [{ ...smtp, SMTP_USER: 'only-user' }, 'SMTP_USER/SMTP_PASSWORD: set both or neither'],
      [
        { OUTBOX_WORKER_IN_PROCESS: 'true' },
        'SMTP_HOST: is required when OUTBOX_WORKER_IN_PROCESS=true',
      ],
    ])('rejects inconsistent email settings %#', (extra, issue) => {
      expect(() => loadConfig({ ...validEnv, ...extra })).toThrow(issue);
    });
  });

  describe('argon2', () => {
    it('defaults to the OWASP baseline', () => {
      expect(loadConfig(validEnv).argon2).toEqual({
        memoryCost: 19_456,
        timeCost: 2,
        parallelism: 1,
        maxConcurrency: 4,
      });
    });

    it('refuses parameters below the baseline in production only', () => {
      const weak = { ...validEnv, ARGON2_MEMORY_KIB: '4096', ARGON2_TIME_COST: '1' };
      expect(loadConfig(weak).argon2.memoryCost).toBe(4096);
      expect(() => loadConfig({ ...weak, NODE_ENV: 'production' })).toThrow(/OWASP baseline/);
    });
  });

  it('never includes variable values in the error message', () => {
    const env = { ...validEnv, DATABASE_URL: 'mysql://user:leaked-password@host/db', PORT: 'x' };
    try {
      loadConfig(env);
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('PORT');
      expect(message).not.toContain('leaked-password');
    }
  });
});
