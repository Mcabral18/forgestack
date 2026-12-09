import { describe, expect, it } from 'vitest';
import { PAGINATION, paginationQuerySchema } from './pagination.js';

describe('paginationQuerySchema', () => {
  it('applies the default limit', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: PAGINATION.defaultLimit });
  });

  it('coerces numeric strings from the query string', () => {
    expect(paginationQuerySchema.parse({ limit: '50' }).limit).toBe(50);
  });

  it.each([0, -1, 101, 1.5, 'abc'])('rejects limit=%s', (limit) => {
    expect(paginationQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it('rejects oversized cursors', () => {
    const cursor = 'a'.repeat(PAGINATION.maxCursorLength + 1);
    expect(paginationQuerySchema.safeParse({ cursor }).success).toBe(false);
  });
});
