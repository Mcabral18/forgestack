import { cn } from '../lib/cn';

/** The ForgeStack mark: an "F" struck from an ember-colored bar. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-7 shrink-0', className)}>
      <rect width="32" height="32" rx="8" className="fill-fg" />
      <path d="M10 9h12v3.2h-8.4v3.4h7v3.2h-7V23H10z" className="fill-accent" />
    </svg>
  );
}

export function Logo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      {collapsed ? (
        <span className="sr-only">ForgeStack</span>
      ) : (
        <span className="text-[15px] font-semibold tracking-tight text-fg">ForgeStack</span>
      )}
    </span>
  );
}
