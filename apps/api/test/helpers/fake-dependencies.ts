import type { AppDependencies } from '../../src/app.js';

type FakeBehaviour = 'up' | 'down' | 'hang';

function fakeDependency(behaviour: FakeBehaviour) {
  return {
    closed: false,
    ping(signal: AbortSignal): Promise<void> {
      if (behaviour === 'up') return Promise.resolve();
      if (behaviour === 'down') return Promise.reject(new Error('connection refused'));
      // Never settles on its own; only the health-check timeout ends it.
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    },
    close(): Promise<void> {
      this.closed = true;
      return Promise.resolve();
    },
  };
}

export function fakeDependencies(
  options: { database?: FakeBehaviour; redis?: FakeBehaviour } = {},
): AppDependencies & {
  database: ReturnType<typeof fakeDependency>;
  redis: ReturnType<typeof fakeDependency>;
} {
  return {
    database: fakeDependency(options.database ?? 'up'),
    redis: fakeDependency(options.redis ?? 'up'),
  };
}
