export {
  createSendEmailHandler,
  SEND_EMAIL_JOB,
  sendEmailJob,
  type SendEmailPayload,
} from './send-email-job.js';
export { createEmailTransport, type EmailMessage, type EmailTransport } from './transport.js';
export {
  accountExistsTemplate,
  escapeHtml,
  passwordChangedTemplate,
  passwordResetTemplate,
  verifyEmailTemplate,
  type RenderedEmail,
} from './templates.js';
