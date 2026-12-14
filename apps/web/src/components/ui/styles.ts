import { cn } from '../../lib/cn';

/** Text inputs, selects and textareas share one look and one focus ring. */
export const inputClass = cn(
  'block w-full rounded-md border border-line bg-surface px-3 text-sm text-fg shadow-xs',
  'placeholder:text-fg-subtle transition-[border-color,box-shadow] duration-150',
  'hover:border-line-strong',
  'focus:border-accent focus:ring-3 focus:ring-accent/20 focus:outline-none',
  'disabled:cursor-not-allowed disabled:opacity-60',
  'aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/20',
);

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg shadow-xs hover:bg-accent-hover',
  secondary:
    'border border-line bg-surface text-fg shadow-xs hover:bg-surface-hover hover:border-line-strong',
  ghost: 'text-fg-muted hover:bg-surface-hover hover:text-fg',
  danger: 'bg-danger text-white shadow-xs hover:opacity-90 dark:text-[#1b0606]',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-2.5 text-[13px]',
  md: 'h-9 gap-2 px-3.5 text-sm',
};

/** Classes for anything that looks like a button (also links styled as buttons). */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md') {
  return cn(
    'inline-flex shrink-0 select-none items-center justify-center rounded-md font-medium whitespace-nowrap',
    'transition-[background-color,border-color,color,opacity,transform] duration-150 active:scale-[0.98]',
    'disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress',
    variants[variant],
    sizes[size],
  );
}
