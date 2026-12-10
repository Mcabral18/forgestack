import type { ReactNode } from 'react';

export function AuthCard({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="mx-auto max-w-sm space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
      {footer ? <div className="space-y-1 text-sm text-slate-600">{footer}</div> : null}
    </section>
  );
}
