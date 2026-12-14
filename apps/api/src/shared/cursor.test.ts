import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from './app-error.js';
import { decodeCursor, encodeCursor, toPage } from './cursor.js';

const schema = z.object({ id: z.uuid() }).strict();
const ID = '01890a5d-ac96-774b-bcce-b302099a8057';

describe('cursor', () => {
  it('round-trips a sort key', () => {
    expect(decodeCursor(encodeCursor({ id: ID }), schema)).toEqual({ id: ID });
  });

  it('returns undefined when there is no cursor', () => {
    expect(decodeCursor(undefined, schema)).toBeUndefined();
  });

  it.each([
    ['not base64 JSON', '!!!'],
    ['JSON of the wrong shape', encodeCursor({ id: 'not-a-uuid' })],
    ['extra keys', encodeCursor({ id: ID, role: 'owner' })],
    ['a JSON scalar', encodeCursor(42)],
  ])('rejects %s with 400 INVALID_CURSOR', (_label, cursor) => {
    let error: unknown;
    try {
      decodeCursor(cursor, schema);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'INVALID_CURSOR', statusCode: 400 });
  });

  it('splits limit + 1 rows into a page and a cursor', () => {
    const page = toPage(
      [1, 2, 3],
      2,
      (n) => n * 10,
      (n) => ({ n }),
    );
    expect(page.items).toEqual([10, 20]);
    expect(page.pagination).toEqual({
      limit: 2,
      hasMore: true,
      nextCursor: encodeCursor({ n: 2 }),
    });
  });

  it('has no next cursor on the last page', () => {
    const page = toPage(
      [1, 2],
      2,
      (n) => n,
      (n) => ({ n }),
    );
    expect(page.pagination).toEqual({ limit: 2, hasMore: false, nextCursor: null });
  });
});
