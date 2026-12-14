import { X } from 'lucide-react';
import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';
import { IconButton } from './Button';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal focus management: focus moves in (to `[data-autofocus]` or the first control), Tab
 * stays inside, Escape closes, and focus returns to the opener on close.
 */
function useModal(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const node = panel.current;
    const first =
      node?.querySelector<HTMLElement>('[data-autofocus]') ??
      node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus();

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const start = items[0];
      const end = items.at(-1);
      if (!start || !end) return;
      if (event.shiftKey && document.activeElement === start) {
        event.preventDefault();
        end.focus();
      } else if (!event.shiftKey && document.activeElement === end) {
        event.preventDefault();
        start.focus();
      }
    }
    document.addEventListener('keydown', onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      opener?.focus();
    };
  }, [open]);

  return panel;
}

type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** `alertdialog` for confirmations of destructive actions. */
  role?: 'dialog' | 'alertdialog';
  size?: 'sm' | 'md' | 'lg';
  /** Slide in as a side panel. */
  variant?: 'center' | 'drawer';
  side?: 'left' | 'right';
};

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  role = 'dialog',
  size = 'md',
  variant = 'center',
  side = 'right',
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panel = useModal(open, onClose);
  if (!open) return null;

  const drawer = variant === 'drawer';
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden="true"
        className="absolute inset-0 animate-fade-in bg-overlay"
        onMouseDown={onClose}
      />
      <div
        className={cn(
          'pointer-events-none absolute inset-0 flex',
          drawer
            ? side === 'right'
              ? 'justify-end'
              : 'justify-start'
            : 'items-end justify-center p-0 sm:items-center sm:p-4',
        )}
      >
        <div
          ref={panel}
          role={role}
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={-1}
          className={cn(
            'pointer-events-auto flex max-h-full w-full flex-col border-line bg-surface shadow-lg focus:outline-none',
            drawer
              ? side === 'right'
                ? 'h-full max-w-md animate-slide-in-right border-l'
                : 'h-full max-w-72 animate-slide-in-left border-r'
              : 'max-h-[90dvh] animate-pop-in rounded-t-xl border sm:rounded-xl',
            !drawer && size === 'sm' && 'sm:max-w-sm',
            !drawer && size === 'md' && 'sm:max-w-lg',
            !drawer && size === 'lg' && 'sm:max-w-2xl',
          )}
        >
          <div className="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-fg">
                {title}
              </h2>
              {description ? (
                <div id={descriptionId} className="mt-1 text-[13px] text-fg-muted">
                  {description}
                </div>
              ) : null}
            </div>
            <IconButton label="Close" size="sm" onClick={onClose} className="-mr-1.5">
              <X className="size-4" />
            </IconButton>
          </div>
          {children ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
          ) : null}
          {footer ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3 sm:rounded-b-xl">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
