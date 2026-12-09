import { Redis } from 'ioredis';
import { once } from 'node:events';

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
      // Right after startup (or during a reconnect) the client is not ready yet and, with the
      // offline queue disabled, PING would fail immediately. Wait for readiness within the
      // caller's deadline instead; an 'error' event or the abort signal rejects.
      if (client.status !== 'ready') await once(client, 'ready', { signal });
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
