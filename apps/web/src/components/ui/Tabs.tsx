import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '../../lib/cn';

export type TabLink = {
  label: string;
  to: string;
  active: boolean;
  icon?: ReactNode;
  count?: number;
};

/** Navigation tabs backed by URLs (shareable, back-button friendly). */
export function TabLinks({ label, tabs }: { label: string; tabs: TabLink[] }) {
  return (
    <nav aria-label={label} className="-mb-px flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          replace
          aria-current={tab.active ? 'page' : undefined}
          className={cn(
            'flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 pt-1 pb-2.5 text-[13px] font-medium transition-colors',
            tab.active
              ? 'border-accent text-fg'
              : 'border-transparent text-fg-muted hover:border-line-strong hover:text-fg',
          )}
        >
          {tab.icon}
          {tab.label}
          {tab.count !== undefined ? (
            <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-fg-muted tabular-nums">
              {tab.count}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}

export type Segment<T extends string> = { value: T; label: string; icon?: ReactNode };

/** A small set of mutually exclusive options (view switchers). */
export function SegmentedControl<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Segment<T>[];
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg bg-surface-2 p-0.5 ring-1 ring-line"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => {
            onChange(option.value);
          }}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-colors',
            value === option.value
              ? 'bg-surface text-fg shadow-xs ring-1 ring-line'
              : 'text-fg-muted hover:text-fg',
          )}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}
