import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createDatabase } from '../../src/infrastructure/database/client.js';
import { outbox } from '../../src/infrastructure/database/schema/index.js';
import { sendEmailJob } from '../../src/infrastructure/email/index.js';
import { enqueueOutboxJob } from '../../src/infrastructure/outbox/index.js';
import { createOutbox } from '../../src/outbox-handlers.js';

/** End to end through the real SMTP server (Mailpit): outbox row → worker → SMTP → inbox. */
const config = loadConfig();
const mailpit = process.env['MAILPIT_API_URL'] ?? 'http://127.0.0.1:8025';
const email = config.email;
if (!email) throw new Error('Set SMTP_HOST and EMAIL_FROM (see .env.example) for email tests.');

const database = createDatabase({ connectionString: config.databaseUrl, poolMax: 2 });
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const running = createOutbox({ db: database.db, config, email, logger });

type MailpitList = { messages: { ID: string; Subject: string; To: { Address: string }[] }[] };
type MailpitMessage = { HTML: string; Text: string };

async function mailpitJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${mailpit}${path}`, init);
  if (!response.ok) throw new Error(`Mailpit ${path}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

afterAll(async () => {
  await running.stop();
  await database.close();
});

beforeEach(async () => {
  await database.db.delete(outbox);
  await fetch(`${mailpit}/api/v1/messages`, { method: 'DELETE' });
});

describe('email.send through the outbox', () => {
  it('delivers a rendered, escaped email to the SMTP server', async () => {
    await enqueueOutboxJob(
      database.db,
      sendEmailJob({
        template: 'account-exists',
        to: 'ana@example.com',
        displayName: '<b>Ana</b>',
      }),
    );

    expect(await running.worker.runOnce()).toBe(1);

    const list = await mailpitJson<MailpitList>('/api/v1/messages');
    expect(list.messages).toHaveLength(1);
    const [message] = list.messages;
    expect(message?.Subject).toBe('Someone tried to sign up with your email');
    expect(message?.To.map((t) => t.Address)).toEqual(['ana@example.com']);

    const full = await mailpitJson<MailpitMessage>(`/api/v1/message/${message?.ID ?? ''}`);
    expect(full.HTML).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(full.HTML).not.toContain('<b>Ana</b>');
    expect(full.Text).toContain(`${config.appOrigin}/forgot-password`);

    const [row] = await database.db.select().from(outbox);
    expect(row?.status).toBe('done');
  });

  it('marks an invalid payload dead without contacting SMTP', async () => {
    await enqueueOutboxJob(database.db, {
      type: 'email.send',
      payload: { template: 'unknown', to: 'not-an-email' },
    });
    await running.worker.runOnce();
    const [row] = await database.db.select().from(outbox);
    expect(row).toMatchObject({ status: 'dead', attempts: 1 });
    const list = await mailpitJson<MailpitList>('/api/v1/messages');
    expect(list.messages).toHaveLength(0);
  });
});
