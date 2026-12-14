import { Check } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '../../lib/cn';

export type MenuItem =
  | {
      kind?: 'button';
      label: string;
      icon?: ReactNode;
      onSelect: () => void;
      danger?: boolean;
      disabled?: boolean;
      /** Makes it a radio item (one of a set, like the theme). */
      checked?: boolean;
    }
  | { kind: 'link'; label: string; icon?: ReactNode; to: string }
  | { kind: 'separator' };

const itemClass =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-fg outline-none hover:bg-surface-hover focus-visible:bg-surface-hover disabled:opacity-50';

/**
 * A menu button (WAI-ARIA menu pattern): arrows move between items, Escape closes and returns
 * focus to the trigger, a click outside closes.
 */
export function Menu({
  label,
  trigger,
  items,
  align = 'end',
  side = 'bottom',
  triggerClassName,
  header,
}: {
  /** Accessible name of the trigger. */
  label: string;
  trigger: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  triggerClassName?: string;
  header?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const menu = root.current?.querySelector<HTMLElement>('[role=menu]');
    menu?.querySelector<HTMLElement>('[role^=menuitem]:not([disabled])')?.focus();
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  function onKeyDown(event: React.KeyboardEvent) {
    const items = [
      ...(root.current?.querySelectorAll<HTMLElement>('[role^=menuitem]:not([disabled])') ?? []),
    ];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items.at(-1)?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  const close = () => {
    setOpen(false);
  };

  return (
    <div ref={root} className="relative" onKeyDown={open ? onKeyDown : undefined}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className={cn(
            'absolute z-40 min-w-48 animate-pop-in rounded-lg border border-line bg-surface p-1 shadow-lg',
            align === 'end' ? 'right-0' : 'left-0',
            side === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5',
          )}
        >
          {header}
          {items.map((item, i) => {
            if (item.kind === 'separator') {
              return (
                <div key={`sep-${String(i)}`} role="separator" className="my-1 h-px bg-line" />
              );
            }
            if (item.kind === 'link') {
              return (
                <Link
                  key={item.label}
                  role="menuitem"
                  to={item.to}
                  onClick={close}
                  className={itemClass}
                >
                  {item.icon}
                  {item.label}
                </Link>
              );
            }
            return (
              <button
                key={item.label}
                type="button"
                role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={item.checked}
                disabled={item.disabled}
                onClick={() => {
                  close();
                  item.onSelect();
                }}
                className={cn(itemClass, item.danger && 'text-danger')}
              >
                {item.icon}
                <span className="flex-1">{item.label}</span>
                {item.checked ? (
                  <Check aria-hidden="true" className="size-3.5 text-accent-text" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
