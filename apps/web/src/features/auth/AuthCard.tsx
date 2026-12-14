import type { ReactNode } from 'react';
import { LogoMark } from '../../app/Logo';

/** Centered card for the sign-in flows: mark, title, optional subtitle, form, footer links. */
export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex flex-1 items-start justify-center px-4 py-12 sm:items-center sm:py-16">
      <section className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <LogoMark className="mb-5 size-9" />
          <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
          {description ? <p className="mt-1.5 text-[13px] text-fg-muted">{description}</p> : null}
        </div>
        <div className="space-y-4 rounded-xl border border-line bg-surface p-6 shadow-sm">
          {children}
        </div>
        {footer ? (
          <div className="mt-5 space-y-1.5 text-center text-[13px] text-fg-muted">{footer}</div>
        ) : null}
      </section>
    </div>
  );
}

/** Links inside auth pages. */
export const authLinkClass = 'font-medium text-accent-text underline-offset-4 hover:underline';
