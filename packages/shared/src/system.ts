import { z } from 'zod';
import { successResponseSchema } from './envelope.js';

export const apiMetaSchema = z.object({
  name: z.string(),
  apiVersion: z.literal('v1'),
  serverTime: z.iso.datetime(),
});
export type ApiMeta = z.infer<typeof apiMetaSchema>;

export const apiMetaResponseSchema = successResponseSchema(apiMetaSchema);
