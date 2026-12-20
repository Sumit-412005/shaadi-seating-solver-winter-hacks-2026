import { LoaderCircle } from 'lucide-react';
import { Link } from 'react-router';

const BASE = 'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-55 disabled:cursor-not-allowed';

const VARIANT = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800',
  secondary: 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-brand-50',
  quiet: 'text-brand-700 hover:bg-brand-50',
  danger: 'bg-bad-600 text-white hover:bg-bad-800',
};

const SIZE = { md: 'min-h-10 px-4 text-sm', sm: 'min-h-8 px-3 text-[13px]' };

const classesOf = (variant, size, className) => `${BASE} ${VARIANT[variant]} ${SIZE[size]} ${className}`;

/** @param {{ icon?: any, isBusy?: boolean, variant?: string, size?: string, [prop: string]: any }} props */
export function Button({ icon: Icon, isBusy = false, variant = 'primary', size = 'md', className = '', children, disabled, ...props }) {
  return (
    <button type="button" className={classesOf(variant, size, className)} disabled={disabled || isBusy} aria-busy={isBusy || undefined} {...props}>
      {isBusy ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : Icon && <Icon aria-hidden className="size-4" />}
      {children}
    </button>
  );
}

/** A link that looks like a button, for going to another screen. */
export function ButtonLink({ icon: Icon, variant = 'primary', size = 'md', className = '', children, ...props }) {
  return (
    <Link className={classesOf(variant, size, className)} {...props}>
      {Icon && <Icon aria-hidden className="size-4" />}
      {children}
    </Link>
  );
}
