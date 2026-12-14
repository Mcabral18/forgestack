/**
 * Plain-text + HTML email templates. Every interpolated value is HTML-escaped; links are built by
 * the caller from the configured APP_ORIGIN only (never from request headers), so an attacker
 * cannot point a reset link at another host.
 */

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

export type RenderedEmail = { subject: string; text: string; html: string };

type Paragraph = string | { href: string; label: string };

function render(
  subject: string,
  greetingName: string,
  paragraphs: readonly Paragraph[],
): RenderedEmail {
  const greeting = `Hi ${greetingName},`;
  const textBody = paragraphs
    .map((p) => (typeof p === 'string' ? p : `${p.label}:\n${p.href}`))
    .join('\n\n');
  const htmlBody = paragraphs
    .map((p) =>
      typeof p === 'string'
        ? `<p>${escapeHtml(p)}</p>`
        : `<p><a href="${escapeHtml(p.href)}">${escapeHtml(p.label)}</a></p>`,
    )
    .join('\n');

  return {
    subject,
    text: `${greeting}\n\n${textBody}\n\n— ForgeStack\n`,
    html: [
      '<!doctype html>',
      '<html><body style="font-family: sans-serif; line-height: 1.5">',
      `<p>${escapeHtml(greeting)}</p>`,
      htmlBody,
      '<p>— ForgeStack</p>',
      '</body></html>',
    ].join('\n'),
  };
}

export function verifyEmailTemplate(input: { displayName: string; link: string }): RenderedEmail {
  return render('Confirm your email address', input.displayName, [
    'Please confirm your email address to finish creating your ForgeStack account.',
    { label: 'Confirm email address', href: input.link },
    'This link expires in 24 hours. If you did not create an account, you can ignore this email.',
  ]);
}

export function passwordResetTemplate(input: { displayName: string; link: string }): RenderedEmail {
  return render('Reset your password', input.displayName, [
    'We received a request to reset your ForgeStack password.',
    { label: 'Choose a new password', href: input.link },
    'This link expires in 30 minutes and can be used once. If you did not ask for it, ignore this email: your password stays the same.',
  ]);
}

export function passwordChangedTemplate(input: { displayName: string }): RenderedEmail {
  return render('Your password was changed', input.displayName, [
    'The password of your ForgeStack account was just changed, and your other sessions were signed out.',
    'If this was not you, reset your password immediately and review your active sessions.',
  ]);
}

/** Sent when someone tries to register an address that already has an account. */
export function accountExistsTemplate(input: { displayName: string; link: string }): RenderedEmail {
  return render('Someone tried to sign up with your email', input.displayName, [
    'Someone tried to create a ForgeStack account with this email address, which already has an account.',
    'If it was you, sign in instead. If you forgot your password, you can reset it:',
    { label: 'Reset your password', href: input.link },
    'If it was not you, you can ignore this email.',
  ]);
}

/** Sent to the NEW address: the change applies only when this link is opened. */
export function confirmEmailChangeTemplate(input: {
  displayName: string;
  link: string;
}): RenderedEmail {
  return render('Confirm your new email address', input.displayName, [
    'You asked to use this address for your ForgeStack account. Open the link below within 1 hour to confirm it:',
    { label: 'Confirm the new address', href: input.link },
    'If you did not ask for this, you can ignore this email: nothing changes.',
  ]);
}

/** Sent to the OLD address when a change is requested. */
export function emailChangeRequestedTemplate(input: {
  displayName: string;
  newEmail: string;
}): RenderedEmail {
  return render('Your email address is about to change', input.displayName, [
    `Someone signed in to your ForgeStack account asked to change its email address to ${input.newEmail}. The change applies only after that address is confirmed.`,
    'If this was not you, change your password now and sign out your other sessions.',
  ]);
}

/** Sent to the OLD address once the change is done. */
export function emailChangedTemplate(input: { displayName: string }): RenderedEmail {
  return render('Your email address was changed', input.displayName, [
    'The email address of your ForgeStack account was changed. You now sign in with the new address.',
    'If this was not you, contact support immediately.',
  ]);
}
