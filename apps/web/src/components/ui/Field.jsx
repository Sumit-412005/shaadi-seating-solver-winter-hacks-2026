import { Search } from 'lucide-react';
import { useId } from 'react';

const CONTROL = 'min-h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-faint disabled:bg-plain-50';

/** @param {{ label: string, hint?: string, children: (id: string) => import('react').ReactNode, className?: string }} props */
function Field({ label, hint, children, className = '' }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <p className="mt-1 text-[13px] text-ink-faint">{hint}</p>}
    </div>
  );
}

/** `onChange` gets the text. */
export const TextField = ({ label, hint, className, onChange, ...props }) => (
  <Field label={label} hint={hint} className={className}>
    {(id) => <input id={id} className={`${CONTROL} w-full`} onChange={(e) => onChange(e.target.value)} {...props} />}
  </Field>
);

/** `options`: pairs of value and text. */
export const SelectField = ({ label, hint, className, options, onChange, ...props }) => (
  <Field label={label} hint={hint} className={className}>
    {(id) => (
      <select id={id} className={`${CONTROL} w-full`} onChange={(e) => onChange(e.target.value)} {...props}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    )}
  </Field>
);

/** A filter above a list: its name is only for screen readers, because the first option says what it is. */
export const FilterSelect = ({ label, options, onChange, className = '', ...props }) => (
  <select aria-label={label} className={`${CONTROL} max-w-full pr-8 ${className}`} onChange={(e) => onChange(e.target.value)} {...props}>
    {options.map(([value, text]) => (
      <option key={value} value={value}>
        {text}
      </option>
    ))}
  </select>
);

export const SearchField = ({ label, onChange, className = '', ...props }) => (
  <div className={`relative ${className}`}>
    <Search aria-hidden className="pointer-events-none absolute top-3 left-3 size-4 text-ink-faint" />
    <input type="search" aria-label={label} placeholder={label} className={`${CONTROL} w-full pl-9`} onChange={(e) => onChange(e.target.value)} {...props} />
  </div>
);

export const Checkbox = ({ label, hint, onChange, ...props }) => (
  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
    <input type="checkbox" className="mt-0.5 size-4 accent-brand-700" onChange={(e) => onChange(e.target.checked)} {...props} />
    <span>
      <span className="font-medium">{label}</span>
      {hint && <span className="block text-[13px] text-ink-faint">{hint}</span>}
    </span>
  </label>
);

/** One of a few choices, side by side. @param {{ label: string, options: Array<[string, string]>, value: string, onChange: (value: string) => void, size?: 'sm'|'md', disabled?: boolean }} props */
export function SegmentedControl({ label, options, value, onChange, size = 'md', disabled = false }) {
  const name = useId();
  return (
    <fieldset className="inline-flex rounded-lg border border-line bg-plain-50 p-0.5" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {options.map(([option, text]) => (
        <label
          key={option}
          className={`cursor-pointer rounded-md font-medium text-ink-soft has-checked:bg-surface has-checked:text-brand-800 has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-brand-600 ${size === 'sm' ? 'px-2.5 py-1 text-[13px]' : 'px-3 py-1.5 text-sm'}`}
        >
          <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="sr-only" />
          {text}
        </label>
      ))}
    </fieldset>
  );
}
