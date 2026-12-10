/** Raised when the wait queue is full: callers should answer 503 instead of queueing forever. */
export class SemaphoreQueueFullError extends Error {
  constructor() {
    super('Too many operations waiting');
    this.name = 'SemaphoreQueueFullError';
  }
}

export type Semaphore = {
  /** Runs `task` once a slot is free. Rejects immediately when the queue is full. */
  run: <T>(task: () => Promise<T>) => Promise<T>;
  readonly active: number;
  readonly waiting: number;
};

/**
 * Bounded concurrency with a bounded queue. Protects memory-hard work (Argon2: tens of MiB per
 * operation) from turning a request flood into memory exhaustion (STACK.md R2).
 */
export function createSemaphore(maxConcurrent: number, maxQueue: number): Semaphore {
  let active = 0;
  const queue: (() => void)[] = [];

  const release = () => {
    const next = queue.shift();
    if (next) next();
    else active--;
  };

  return {
    async run(task) {
      if (active < maxConcurrent) {
        active++;
      } else {
        if (queue.length >= maxQueue) throw new SemaphoreQueueFullError();
        // The slot is handed over directly by release(), so `active` stays unchanged.
        await new Promise<void>((resolve) => queue.push(resolve));
      }
      try {
        return await task();
      } finally {
        release();
      }
    },
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
  };
}
