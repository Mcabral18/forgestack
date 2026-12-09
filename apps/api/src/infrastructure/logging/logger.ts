import type { FastifyServerOptions } from 'fastify';
import type { Config } from '../../config/env.js';

/**
 * Paths removed from every log line. Never log credentials, tokens or cookies
 * (docs/SECURITY.md → Logging and sensitive data).
 */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
  '*.csrfToken',
  '*.passwordHash',
  '*.tokenHash',
];

export function buildLoggerOptions(config: Config): NonNullable<FastifyServerOptions['logger']> {
  return {
    level: config.logLevel,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    // Pretty output only for humans in development. pino-pretty is a dev dependency.
    ...(config.nodeEnv === 'development'
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss.l' } } }
      : {}),
  };
}
