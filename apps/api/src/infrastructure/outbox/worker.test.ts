import { describe, expect, it } from 'vitest';
import { backoffMs } from './worker.js';

describe('backoffMs', () => {
  it('doubles from 5 s without jitter', () => {
    const noJitter = () => 0.5;
    expect([1, 2, 3, 4].map((attempt) => backoffMs(attempt, noJitter))).toEqual([
      5_000, 10_000, 20_000, 40_000,
    ]);
  });

  it('caps at one hour', () => {
    expect(backoffMs(30, () => 0.5)).toBe(3_600_000);
  });

  it('applies at most ±20 % jitter', () => {
    expect(backoffMs(1, () => 0)).toBe(4_000);
    expect(backoffMs(1, () => 1)).toBe(6_000);
  });
});
