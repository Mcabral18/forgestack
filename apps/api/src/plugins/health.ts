import type { FastifyInstance } from 'fastify';

export type HealthCheck = (signal: AbortSignal) => Promise<void>;

export type HealthPluginOptions = {
  checks: Readonly<Record<string, HealthCheck>>;
  timeoutMs?: number;
};

async function runCheck(check: HealthCheck, timeoutMs: number): Promise<boolean> {
  const signal = AbortSignal.timeout(timeoutMs);
  const timeout = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => {
      reject(new Error('Health check timed out'));
    });
  });
  try {
    await Promise.race([check(signal), timeout]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Liveness and readiness probes (STACK.md §16). Not under /api/v1 and not meant to be routed
 * publicly by the reverse proxy.
 */
export function healthPlugin(
  app: FastifyInstance,
  options: HealthPluginOptions,
  done: (err?: Error) => void,
): void {
  const timeoutMs = options.timeoutMs ?? 500;
  let shuttingDown = false;

  app.addHook('preClose', (next) => {
    shuttingDown = true;
    next();
  });

  // Liveness: the process is up and the event loop responds. No dependency checks.
  app.get('/health/live', { schema: { hide: true } }, (_request, reply) =>
    reply.header('cache-control', 'no-store').send({ status: 'ok' }),
  );

  // Readiness: dependencies reachable, not shutting down, not under pressure.
  app.get('/health/ready', { schema: { hide: true } }, async (_request, reply) => {
    const names = Object.keys(options.checks);
    const results = await Promise.all(
      names.map((name) => {
        const check = options.checks[name];
        return check ? runCheck(check, timeoutMs) : Promise.resolve(false);
      }),
    );
    const checks = Object.fromEntries(names.map((name, i) => [name, results[i] ? 'up' : 'down']));
    const underPressure = app.isUnderPressure();
    const ready = !shuttingDown && !underPressure && results.every(Boolean);

    return reply
      .status(ready ? 200 : 503)
      .header('cache-control', 'no-store')
      .send({ status: ready ? 'ok' : 'unavailable', checks });
  });

  done();
}
