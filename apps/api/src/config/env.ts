import { z } from 'zod';

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');

const logLevel = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  // 0 = ephemeral port (used by tests).
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  LOG_LEVEL: logLevel.default('info'),
  /** Public origin of the SPA, e.g. https://app.example. Used for email links and Origin checks. */
  APP_ORIGIN: z.url(),
  /** Application role connection string (DML only). */
  DATABASE_URL: z.url().startsWith('postgres'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.url().startsWith('redis'),
  /**
   * Comma-separated IPs/CIDRs of the trusted reverse proxy. Leave unset when the API
   * is reached directly (development). Never "true": see STACK.md §7.2.
   */
  TRUST_PROXY: z.string().min(1).optional(),
  /** Serve Swagger UI at /api/docs. Defaults to true outside production. */
  ENABLE_API_DOCS: booleanString.optional(),
});

export type Config = {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  host: string;
  port: number;
  logLevel: z.infer<typeof logLevel>;
  appOrigin: string;
  databaseUrl: string;
  dbPoolMax: number;
  redisUrl: string;
  trustProxy: string[] | false;
  enableApiDocs: boolean;
};

/** Thrown when the environment is invalid. The message lists variable names only, never values. */
export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Parses and validates environment variables. This is the only place that reads `process.env`
 * (STACK.md §18).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Report variable names and the kind of problem only, so secrets never reach logs.
    const issues = parsed.error.issues.map((issue) => {
      const name = issue.path.join('.') || '(root)';
      return issue.code === 'invalid_type' && issue.input === undefined
        ? `${name}: is required`
        : `${name}: is invalid (${issue.code})`;
    });
    throw new ConfigError(issues);
  }

  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    appOrigin: new URL(e.APP_ORIGIN).origin,
    databaseUrl: e.DATABASE_URL,
    dbPoolMax: e.DB_POOL_MAX,
    redisUrl: e.REDIS_URL,
    trustProxy: e.TRUST_PROXY
      ? e.TRUST_PROXY.split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : false,
    enableApiDocs: e.ENABLE_API_DOCS ?? e.NODE_ENV !== 'production',
  };
}
