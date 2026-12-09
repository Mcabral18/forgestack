import { z } from 'zod';

export const PAGINATION = {
  defaultLimit: 20,
  maxLimit: 100,
  maxCursorLength: 512,
} as const;

/** Query-string schema shared by every list endpoint (keyset pagination). */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGINATION.maxLimit).default(PAGINATION.defaultLimit),
  cursor: z.string().min(1).max(PAGINATION.maxCursorLength).optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const paginationMetaSchema = z.object({
  limit: z.number().int(),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
});
export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

/** Builds the standard paginated envelope `{ success, data: [...], meta: { pagination } }`. */
export function paginatedResponseSchema<TItem extends z.ZodType>(item: TItem) {
  return z.object({
    success: z.literal(true),
    data: z.array(item),
    meta: z.object({ pagination: paginationMetaSchema }),
  });
}
