import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

export type Crumb = { label: string; to?: string };

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex min-w-0 flex-wrap items-center gap-1 text-[13px] text-fg-muted">
        {items.map((item, i) => (
          <li key={`${item.label}-${String(i)}`} className="flex min-w-0 items-center gap-1">
            {i > 0 ? (
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-fg-subtle" />
            ) : null}
            {item.to ? (
              <Link to={item.to} className="truncate rounded hover:text-fg">
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="truncate text-fg">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Every page starts the same way: where you are, what this is, what you can do. */
export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  meta,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  meta?: ReactNode;
}) {
  return (
    <header className="mb-6 space-y-3">
      {breadcrumbs ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight break-words text-fg">{title}</h1>
            {meta}
          </div>
          {description ? (
            <div className="max-w-2xl text-[13px] text-fg-muted">{description}</div>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
