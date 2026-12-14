import { z } from 'zod';
import type { OutboxHandler, OutboxJob } from '../outbox/index.js';
import { PermanentJobError } from '../outbox/index.js';
import {
  accountExistsTemplate,
  emailChangedTemplate,
  emailChangeRequestedTemplate,
  passwordChangedTemplate,
  type RenderedEmail,
} from './templates.js';
import type { EmailTransport } from './transport.js';

export const SEND_EMAIL_JOB = 'email.send';

/**
 * Notification emails that carry no secret. Emails with a token link (verification, reset) are
 * NOT sent through this job: their handlers create the token inside the worker (docs/adr/0002).
 */
const sendEmailPayloadSchema = z.discriminatedUnion('template', [
  z.object({
    template: z.literal('password-changed'),
    to: z.email().max(254),
    displayName: z.string().min(1).max(100),
  }),
  z.object({
    template: z.literal('account-exists'),
    to: z.email().max(254),
    displayName: z.string().min(1).max(100),
  }),
  z.object({
    template: z.literal('email-change-requested'),
    to: z.email().max(254),
    displayName: z.string().min(1).max(100),
    newEmail: z.email().max(254),
  }),
  z.object({
    template: z.literal('email-changed'),
    to: z.email().max(254),
    displayName: z.string().min(1).max(100),
  }),
]);

export type SendEmailPayload = z.infer<typeof sendEmailPayloadSchema>;

/** Builds a typed `email.send` outbox job. */
export function sendEmailJob(payload: SendEmailPayload): OutboxJob {
  return { type: SEND_EMAIL_JOB, payload };
}

function renderTemplate(payload: SendEmailPayload, appOrigin: string): RenderedEmail {
  switch (payload.template) {
    case 'password-changed':
      return passwordChangedTemplate({ displayName: payload.displayName });
    case 'account-exists':
      return accountExistsTemplate({
        displayName: payload.displayName,
        link: new URL('/forgot-password', appOrigin).href,
      });
    case 'email-change-requested':
      return emailChangeRequestedTemplate({
        displayName: payload.displayName,
        newEmail: payload.newEmail,
      });
    case 'email-changed':
      return emailChangedTemplate({ displayName: payload.displayName });
  }
}

export function createSendEmailHandler(deps: {
  transport: EmailTransport;
  appOrigin: string;
}): OutboxHandler {
  return async (rawPayload) => {
    const parsed = sendEmailPayloadSchema.safeParse(rawPayload);
    if (!parsed.success) throw new PermanentJobError('Invalid email.send payload');
    const email = renderTemplate(parsed.data, deps.appOrigin);
    await deps.transport.send({ to: parsed.data.to, ...email });
  };
}
