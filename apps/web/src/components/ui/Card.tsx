import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Card({
  className,
  children,
  as: Tag = 'div',
  ...rest
}: {
  className?: string;
  children: ReactNode;
  as?: 'div' | 'section' | 'article';
  'aria-labelledby'?: string;
}) {
  return (
    <Tag {...rest} className={cn('rounded-xl border border-line bg-surface shadow-xs', className)}>
      {children}
    </Tag>
  );
}

/** A card's title row: title, optional description and actions on the right. */
export function CardHeader({
  id,
  title,
  description,
  actions,
}: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <h2 id={id} className="text-sm font-semibold text-fg">
          {title}
        </h2>
        {description ? <p className="mt-0.5 text-[13px] text-fg-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
