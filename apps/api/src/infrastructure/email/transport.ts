import nodemailer from 'nodemailer';
import type { EmailConfig } from '../../config/env.js';

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export type EmailTransport = {
  send: (message: EmailMessage) => Promise<void>;
  /** Connects and authenticates without sending (startup check). */
  verify: () => Promise<void>;
  close: () => void;
};

/**
 * SMTP transport (Mailpit in development, Resend in staging). Security settings:
 * - STARTTLS is mandatory when `requireTls` is set (always in production);
 * - TLS 1.2+ with certificate validation;
 * - file and URL access disabled, so message content can never make Nodemailer read local files
 *   or fetch remote URLs (SSRF);
 * - bounded timeouts, so a stuck SMTP server cannot hold an outbox lease forever.
 */
export function createEmailTransport(config: EmailConfig): EmailTransport {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: config.requireTls,
    ...(config.auth ? { auth: config.auth } : {}),
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
  });

  return {
    async send(message) {
      await transporter.sendMail({
        from: config.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    },
    async verify() {
      await transporter.verify();
    },
    close() {
      transporter.close();
    },
  };
}
