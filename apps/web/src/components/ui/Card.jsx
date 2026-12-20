/** @param {{ title?: string, description?: string, action?: import('react').ReactNode, [prop: string]: any }} props */
export function Card({ title, description, action, className = '', children, ...props }) {
  return (
    <section className={`rounded-2xl border border-line bg-surface p-5 ${className}`} {...props}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-ink-soft">{description}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/** @param {{ title: string, description?: import('react').ReactNode, children?: import('react').ReactNode }} props  `children` are the actions. */
export const PageHeader = ({ title, description, children }) => (
  <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0">
      <h1 className="font-display text-3xl text-balance">{title}</h1>
      {description && <p className="mt-1 max-w-2xl text-ink-soft">{description}</p>}
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </header>
);

/** One number with its name. @param {{ label: string, value: import('react').ReactNode, hint?: string, icon?: any, tone?: string }} props */
export const StatTile = ({ label, value, hint, icon: Icon, tone = 'text-brand-700' }) => (
  <div className="rounded-2xl border border-line bg-surface p-4">
    <dt className="flex items-center gap-2 text-sm text-ink-soft">
      {Icon && <Icon aria-hidden className={`size-4 ${tone}`} />}
      {label}
    </dt>
    <dd className="tabular mt-1 text-3xl font-semibold tracking-tight">{value}</dd>
    {hint && <dd className="mt-0.5 text-[13px] text-ink-faint">{hint}</dd>}
  </div>
);
