/** A job that runs on a timer in the worker process (for example, a daily cleanup). */
export type PeriodicTask = {
  start: () => void;
  /** Stops the timer and waits for a run in progress. */
  stop: () => Promise<void>;
  /** Runs once now (also used by tests). Overlapping runs are skipped. */
  runNow: () => Promise<void>;
};

export function createPeriodicTask(options: {
  name: string;
  intervalMs: number;
  /** Delay before the first run, so a restart loop does not hammer the database. */
  initialDelayMs: number;
  run: () => Promise<Record<string, number>>;
  logger: { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void };
}): PeriodicTask {
  const { name, intervalMs, initialDelayMs, run, logger } = options;
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> | null = null;
  let stopped = true;

  async function execute(): Promise<void> {
    try {
      const result = await run();
      logger.info({ task: name, ...result }, 'Periodic task finished');
    } catch (error) {
      logger.error(
        { task: name, err: error instanceof Error ? error.message : String(error) },
        'Periodic task failed',
      );
    }
  }

  function runNow(): Promise<void> {
    running ??= execute().finally(() => {
      running = null;
    });
    return running;
  }

  function schedule(delayMs: number): void {
    timer = setTimeout(() => {
      void runNow().finally(() => {
        if (!stopped) schedule(intervalMs);
      });
    }, delayMs);
    timer.unref();
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      schedule(initialDelayMs);
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      await running;
    },
    runNow,
  };
}
