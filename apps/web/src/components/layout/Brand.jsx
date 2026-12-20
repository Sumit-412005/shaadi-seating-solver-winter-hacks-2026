/** A round table with its seats: the mark of the app. */
export const BrandMark = ({ className = 'size-9' }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={className}>
    <circle cx="16" cy="16" r="5" className="fill-gold" />
    {Array.from({ length: 8 }, (_, i) => (
      <circle key={i} cx={16 + 9.5 * Math.cos((i * Math.PI) / 4)} cy={16 + 9.5 * Math.sin((i * Math.PI) / 4)} r="2.1" fill="currentColor" />
    ))}
  </svg>
);

export const Brand = () => (
  <span className="flex items-center gap-2.5">
    <BrandMark />
    <span className="font-display text-xl leading-tight">Shaadi Seating</span>
  </span>
);
