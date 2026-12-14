import { useState, type ReactNode } from 'react';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import type { ButtonSize, ButtonVariant } from './ui/styles';

/**
 * A destructive action that asks first, in an alert dialog (never `window.confirm`). Focus
 * starts on "Cancel", so Enter never confirms by accident.
 */
export function ConfirmButton({
  label,
  question,
  description,
  confirmLabel = 'Confirm',
  disabled = false,
  onConfirm,
  children,
  variant = 'secondary',
  size = 'sm',
  icon,
  className,
}: {
  label: string;
  question: string;
  description?: ReactNode;
  confirmLabel?: string;
  disabled?: boolean;
  onConfirm: () => void;
  children?: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  className?: string;
}) {
  const [asking, setAsking] = useState(false);
  const close = () => {
    setAsking(false);
  };

  return (
    <>
      <Button
        variant={variant}
        size={size}
        icon={icon}
        disabled={disabled}
        className={className}
        onClick={() => {
          setAsking(true);
        }}
      >
        {label}
        {children}
      </Button>
      <Dialog
        open={asking}
        onClose={close}
        role="alertdialog"
        size="sm"
        title={question}
        description={description}
        footer={
          <>
            <Button data-autofocus onClick={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={disabled}
              onClick={() => {
                close();
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </>
        }
      />
    </>
  );
}
