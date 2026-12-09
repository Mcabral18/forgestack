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
