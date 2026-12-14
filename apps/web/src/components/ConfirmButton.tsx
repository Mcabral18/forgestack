import { useState, type ReactNode } from 'react';

const buttonClass =
  'rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 border border-slate-300 hover:bg-slate-100';
const dangerClass =
  'rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 bg-red-700 text-white hover:bg-red-800';

/**
 * A destructive action that asks once more inline (no `window.confirm`): the first click shows
 * the question with "Confirm" and "Cancel".
 */
export function ConfirmButton({
  label,
  question,
  confirmLabel = 'Confirm',
  disabled = false,
  onConfirm,
  children,
}: {
  label: string;
  question: string;
  confirmLabel?: string;
  disabled?: boolean;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);

  if (!asking) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setAsking(true);
        }}
        className={buttonClass}
      >
        {label}
        {children}
      </button>
    );
  }

  return (
    <span role="group" aria-label={question} className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-700">{question}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
        className={dangerClass}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        onClick={() => {
          setAsking(false);
        }}
        className={buttonClass}
      >
        Cancel
      </button>
    </span>
  );
}
