import { cn } from '../../lib/cn';

/** The project's initial on a tile: a visual anchor; the name is always next to it. */
export function ProjectMark({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const first = name.trim().codePointAt(0);
  const initial = first === undefined ? '?' : String.fromCodePoint(first).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center rounded-lg bg-surface-2 font-semibold text-fg ring-1 ring-line',
        size === 'md' ? 'size-9 text-sm' : 'size-11 text-base',
      )}
    >
      {initial}
    </span>
  );
}
