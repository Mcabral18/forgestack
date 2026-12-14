import { useId, type TextareaHTMLAttributes } from 'react';
import { cn } from '../lib/cn';
import { inputClass } from './ui/styles';

type TextAreaFieldProps = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'id' | 'onChange' | 'value'
> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
};

/** A labelled, controlled textarea; the multi-line sibling of `FormField`. */
export function TextAreaField({ label, value, onChange, error, ...textarea }: TextAreaFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium text-fg">
        {label}
      </label>
      <textarea
        rows={3}
        {...textarea}
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cn(inputClass, 'resize-y py-2 leading-relaxed')}
      />
      {error ? (
        <p id={errorId} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
