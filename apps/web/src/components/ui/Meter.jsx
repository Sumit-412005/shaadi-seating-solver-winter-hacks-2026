/** A bar from 0 to `max`. @param {{ value: number, max: number, label: string, tone?: string, className?: string }} props */
export const Meter = ({ value, max, label, tone = 'bg-brand-600', className = '' }) => (
  <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className={`h-2 overflow-hidden rounded-full bg-plain-50 ${className}`}>
    <div className={`h-full rounded-full ${tone}`} style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` }} />
  </div>
);
