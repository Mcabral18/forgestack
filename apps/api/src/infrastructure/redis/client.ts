import { Redis } from 'ioredis';

export type RedisConnection = {
  client: Redis;
  /** Cheap connectivity check used by readiness. */
  ping: (signal: AbortSignal) => Promise<void>;
  close: () => Promise<void>;
};

export type RedisOptions = {
  url: string;
  onError?: (error: Error) => void;
};

export function createRedis(options: RedisOptions): RedisConnection {
  const client = new Redis(options.url, {
    connectionName: 'forgestack-api',
    // A slow or absent Redis must never stall requests (STACK.md §10, rule 5).
    commandTimeout: 200,
    connectTimeout: 2_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2_000),
  });

  // Without a listener, ioredis connection errors become unhandled 'error' events.
  client.on('error', (error: Error) => options.onError?.(error));

  return {
    client,
    async ping(signal) {
      signal.throwIfAborted();
      await client.ping();
    },
    async close() {
      if (client.status === 'end') return;
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    },
  };
}
