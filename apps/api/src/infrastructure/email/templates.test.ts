import { describe, expect, it } from 'vitest';
import {
  accountExistsTemplate,
  confirmEmailChangeTemplate,
  emailChangedTemplate,
  emailChangeRequestedTemplate,
  escapeHtml,
  passwordChangedTemplate,
  passwordResetTemplate,
  verifyEmailTemplate,
} from './templates.js';

const hostileName = '<script>alert("x")</script> & "Bob" \'O\'';

describe('escapeHtml', () => {
  it('escapes every HTML-significant character', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});

describe('email templates', () => {
  const link = 'https://app.example/verify-email?token=abc_DEF-123';

  it.each([
    ['verify', verifyEmailTemplate({ displayName: hostileName, link })],
    ['reset', passwordResetTemplate({ displayName: hostileName, link })],
    ['changed', passwordChangedTemplate({ displayName: hostileName })],
    ['exists', accountExistsTemplate({ displayName: hostileName, link })],
    ['confirm email change', confirmEmailChangeTemplate({ displayName: hostileName, link })],
    [
      'email change requested',
      emailChangeRequestedTemplate({ displayName: hostileName, newEmail: 'new@example.com' }),
    ],
    ['email changed', emailChangedTemplate({ displayName: hostileName })],
  ])('%s: escapes user data in HTML and keeps plain text readable', (_name, email) => {
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.text).toContain(hostileName);
    expect(email.subject.length).toBeGreaterThan(0);
  });

  it('includes the link in both parts', () => {
    const email = verifyEmailTemplate({ displayName: 'Ana', link });
    expect(email.text).toContain(link);
    expect(email.html).toContain(`href="${link}"`);
  });

  it('cannot break out of the href attribute', () => {
    const email = passwordResetTemplate({
      displayName: 'Ana',
      link: 'https://app.example/x" onclick="evil()',
    });
    expect(email.html).toContain('href="https://app.example/x&quot; onclick=&quot;evil()"');
  });
});
