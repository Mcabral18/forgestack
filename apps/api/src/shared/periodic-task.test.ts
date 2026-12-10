import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPeriodicTask } from './periodic-task.js';

const logger = () => ({ info: vi.fn(), error: vi.fn() });

describe('createPeriodicTask', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs after the initial delay, then on every interval, until stopped', async () => {
    vi.useFakeTimers();
    const run = vi.fn(() => Promise.resolve({ deleted: 1 }));
    const log = logger();
    const task = createPeriodicTask({
      name: 'test',
      intervalMs: 1000,
      initialDelayMs: 100,
      run,
      logger: log,
    });

    task.start();
    await vi.advanceTimersByTimeAsync(99);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(log.info).toHaveBeenCalledWith({ task: 'test', deleted: 1 }, 'Periodic task finished');

    await task.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('logs a failed run and keeps the schedule', async () => {
    vi.useFakeTimers();
    const run = vi
      .fn<() => Promise<Record<string, number>>>()
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValue({});
    const log = logger();
    const task = createPeriodicTask({
      name: 't',
      intervalMs: 10,
      initialDelayMs: 0,
      run,
      logger: log,
    });

    task.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(log.error).toHaveBeenCalledWith({ task: 't', err: 'db down' }, 'Periodic task failed');
    await vi.advanceTimersByTimeAsync(10);
    expect(run).toHaveBeenCalledTimes(2);
    await task.stop();
  });

  it('does not overlap runs and stop() waits for the run in progress', async () => {
    let release: () => void = () => undefined;
    const run = vi.fn(
      () =>
        new Promise<Record<string, number>>((resolve) => {
          release = () => {
            resolve({});
          };
        }),
    );
    const task = createPeriodicTask({
      name: 't',
      intervalMs: 1000,
      initialDelayMs: 1000,
      run,
      logger: logger(),
    });

    const first = task.runNow();
    const second = task.runNow();
    expect(run).toHaveBeenCalledTimes(1);

    let stopped = false;
    const stopping = task.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release();
    await Promise.all([first, second, stopping]);
    expect(stopped).toBe(true);
  });
});
