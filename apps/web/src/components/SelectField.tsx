import { ChevronDown } from 'lucide-react';
import { useId, type SelectHTMLAttributes } from 'react';
import { cn } from '../lib/cn';
import { inputClass } from './ui/styles';

type SelectFieldProps = Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'id' | 'onChange' | 'value' | 'children'
> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  hideLabel?: boolean;
};

export const selectClass = cn(inputClass, 'h-9 appearance-none pr-8');

/** A labelled, controlled native select (keyboard and screen-reader support for free). */
export function SelectField({
  label,
  value,
  onChange,
  options,
  hideLabel = false,
  className,
  ...select
}: SelectFieldProps) {
  const id = useId();
  return (
    <div className={cn('space-y-1.5', className)}>
      <label
        htmlFor={id}
        className={hideLabel ? 'sr-only' : 'block text-[13px] font-medium text-fg'}
      >
        {label}
      </label>
      <div className="relative">
        <select
          {...select}
          id={id}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className={selectClass}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-fg-subtle"
        />
      </div>
    </div>
  );
}
