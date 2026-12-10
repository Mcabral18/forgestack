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
   * A number from 1 to 3 trusts that many proxy hops instead (staging: Vercel → Cloudflare → Render = 3), for
   * platforms whose proxy addresses are not fixed.
   */
  TRUST_PROXY: z
    .string()
    .min(1)
    .refine((value) => value.trim() !== 'true', 'never "true"')
    .optional(),
  /** Serve Swagger UI at /api/docs. Defaults to true outside production. */
  ENABLE_API_DOCS: booleanString.optional(),

  // --- Email (SMTP). Optional for the HTTP API; required wherever the outbox worker runs. ---
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  /** Implicit TLS (port 465). Otherwise STARTTLS is used, and it is mandatory in production. */
  SMTP_SECURE: booleanString.default(false),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  /** Sender, e.g. "ForgeStack <no-reply@example.com>". */
  EMAIL_FROM: z.string().min(3).max(200).optional(),
  /**
   * Run the outbox worker inside the API process (staging on a single free instance only).
   * See docs/adr/0001-in-process-outbox-worker-in-staging.md.
   */
  OUTBOX_WORKER_IN_PROCESS: booleanString.default(false),

  // --- Password hashing (Argon2id). Baseline: OWASP m=19 MiB, t=2, p=1 (STACK.md §11.4). ---
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(1024).max(1_048_576).default(19_456),
  ARGON2_TIME_COST: z.coerce.number().int().min(1).max(10).default(2),
  ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(8).default(1),
  /** Maximum concurrent hash/verify operations per process (STACK.md R2: DoS amplifier). */
  PASSWORD_HASH_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
});

export type EmailConfig = {
  host: string;
  port: number;
  /** Implicit TLS. */
  secure: boolean;
  /** Refuse to send unless STARTTLS succeeds (always true in production). */
  requireTls: boolean;
  auth: { user: string; pass: string } | undefined;
  from: string;
};

export type Argon2Config = {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
  maxConcurrency: number;
};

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
  /** Trusted proxy addresses, a trusted hop count, or false. */
  trustProxy: string[] | number | false;
  enableApiDocs: boolean;
  /** Null when SMTP is not configured (the HTTP API can run without it). */
  email: EmailConfig | null;
  outboxWorkerInProcess: boolean;
  argon2: Argon2Config;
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

function parseTrustProxy(value: string | undefined): string[] | number | false {
  if (!value) return false;
  const trimmed = value.trim();
  if (/^[1-3]$/.test(trimmed)) return Number(trimmed);
  return trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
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
  const isProduction = e.NODE_ENV === 'production';

  // Cross-field rules. Messages name variables only, never values.
  const issues: string[] = [];
  if (e.SMTP_HOST && !e.EMAIL_FROM) issues.push('EMAIL_FROM: is required when SMTP_HOST is set');
  if (Boolean(e.SMTP_USER) !== Boolean(e.SMTP_PASSWORD)) {
    issues.push('SMTP_USER/SMTP_PASSWORD: set both or neither');
  }
  if (e.OUTBOX_WORKER_IN_PROCESS && !e.SMTP_HOST) {
    issues.push('SMTP_HOST: is required when OUTBOX_WORKER_IN_PROCESS=true');
  }
  if (isProduction && (e.ARGON2_MEMORY_KIB < 19_456 || e.ARGON2_TIME_COST < 2)) {
    issues.push('ARGON2_MEMORY_KIB/ARGON2_TIME_COST: below the OWASP baseline (19456 KiB, t=2)');
  }
  if (issues.length > 0) throw new ConfigError(issues);

  const email: EmailConfig | null =
    e.SMTP_HOST && e.EMAIL_FROM
      ? {
          host: e.SMTP_HOST,
          port: e.SMTP_PORT,
          secure: e.SMTP_SECURE,
          requireTls: isProduction || e.SMTP_SECURE,
          auth:
            e.SMTP_USER && e.SMTP_PASSWORD
              ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD }
              : undefined,
          from: e.EMAIL_FROM,
        }
      : null;

  return {
    nodeEnv: e.NODE_ENV,
    isProduction,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    appOrigin: new URL(e.APP_ORIGIN).origin,
    databaseUrl: e.DATABASE_URL,
    dbPoolMax: e.DB_POOL_MAX,
    redisUrl: e.REDIS_URL,
    trustProxy: parseTrustProxy(e.TRUST_PROXY),
    enableApiDocs: e.ENABLE_API_DOCS ?? !isProduction,
    email,
    outboxWorkerInProcess: e.OUTBOX_WORKER_IN_PROCESS,
    argon2: {
      memoryCost: e.ARGON2_MEMORY_KIB,
      timeCost: e.ARGON2_TIME_COST,
      parallelism: e.ARGON2_PARALLELISM,
      maxConcurrency: e.PASSWORD_HASH_CONCURRENCY,
    },
  };
}
