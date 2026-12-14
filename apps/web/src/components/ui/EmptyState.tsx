import type { ReactNode } from 'react';

/** What a list shows when it has nothing: why, and what to do next. */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex flex-col items-center rounded-xl border border-dashed border-line-strong px-6 py-10 text-center"
    >
      {icon ? (
        <div className="mb-3 flex size-10 items-center justify-center rounded-lg bg-surface-2 text-fg-muted ring-1 ring-line">
          {icon}
        </div>
      ) : null}
      <p className="font-medium text-fg">{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-[13px] text-fg-muted">{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
