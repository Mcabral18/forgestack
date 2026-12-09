import { z } from 'zod';

/** Builds the standard success envelope `{ success: true, data, meta? }` for a data schema. */
export function successResponseSchema<TData extends z.ZodType>(data: TData) {
  return z.object({
    success: z.literal(true),
    data,
  });
}

export type SuccessResponse<TData> = {
  success: true;
  data: TData;
};
