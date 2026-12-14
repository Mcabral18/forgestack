import { memberAddedDataSchema, taskAssignedDataSchema } from '@forgestack/shared';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db, DbExecutor } from '../../infrastructure/database/client.js';
import {
  enqueueOutboxJob,
  PermanentJobError,
  type OutboxHandlers,
} from '../../infrastructure/outbox/index.js';
import type { Clock } from '../../shared/clock.js';
import { PG_FOREIGN_KEY_VIOLATION, pgErrorCode } from '../../shared/pg-errors.js';
import { insertNotification } from './repository.js';

export const CREATE_NOTIFICATION_JOB = 'notifications.create';

const jobPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    eventId: z.uuid(),
    userId: z.uuid(),
    type: z.literal('task.assigned'),
    data: taskAssignedDataSchema,
  }),
  z.object({
    eventId: z.uuid(),
    userId: z.uuid(),
    type: z.literal('project.member_added'),
    data: memberAddedDataSchema,
  }),
]);

export type NotificationEvent =
  | { userId: string; type: 'task.assigned'; data: z.infer<typeof taskAssignedDataSchema> }
  | { userId: string; type: 'project.member_added'; data: z.infer<typeof memberAddedDataSchema> };

/**
 * Producers call this inside their business transaction: the notification exists if and only
 * if the change commits, and is written later by the outbox worker. The event id makes the
 * at-least-once delivery idempotent.
 */
export async function enqueueNotification(
  executor: DbExecutor,
  event: NotificationEvent,
): Promise<void> {
  await enqueueOutboxJob(executor, {
    type: CREATE_NOTIFICATION_JOB,
    payload: { eventId: randomUUID(), ...event },
  });
}

export function createNotificationHandlers(deps: { db: Db; clock: Clock }): OutboxHandlers {
  return {
    async [CREATE_NOTIFICATION_JOB](rawPayload) {
      const parsed = jobPayloadSchema.safeParse(rawPayload);
      if (!parsed.success) throw new PermanentJobError('Invalid notification payload');
      const { eventId, userId, type, data } = parsed.data;
      try {
        await insertNotification(deps.db, {
          userId,
          type,
          payload: data,
          eventId,
          now: deps.clock(),
        });
      } catch (error) {
        // The recipient's account is gone: nothing to notify.
        if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) return;
        throw error;
      }
    },
  };
}
