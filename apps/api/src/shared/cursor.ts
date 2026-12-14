import type { z } from 'zod';
import { AppError } from './app-error.js';

/**
 * Opaque keyset-pagination cursors (STACK.md §12.4): base64url JSON of the last row's sort key.
 * Clients must treat them as opaque; the server validates them like any other input.
 */
export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function decodeCursor<T>(cursor: string | undefined, schema: z.ZodType<T>): T | undefined {
  if (cursor === undefined) return undefined;
  try {
    const json: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;
  } catch {
    // fall through
  }
  throw new AppError('INVALID_CURSOR', 400, 'The pagination cursor is invalid.');
}

/** Fetch `limit + 1` rows, then split them into a page and the next cursor. */
export function toPage<TRow, TItem>(
  rows: readonly TRow[],
  limit: number,
  toItem: (row: TRow) => TItem,
  cursorOf: (row: TRow) => unknown,
): { items: TItem[]; pagination: { limit: number; nextCursor: string | null; hasMore: boolean } } {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(toItem),
    pagination: {
      limit,
      nextCursor: hasMore && last !== undefined ? encodeCursor(cursorOf(last)) : null,
      hasMore,
    },
  };
}
