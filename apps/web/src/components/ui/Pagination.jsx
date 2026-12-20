import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatNumber } from '../../lib/format.js';
import { Button } from './Button.jsx';

/** @param {{ page: number, pageSize: number, total: number, onChange: (page: number) => void, noun: string }} props  Pages count from 1. */
export function Pagination({ page, pageSize, total, onChange, noun }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-ink-soft">
      <p aria-live="polite" className="tabular">
        {formatNumber(first)}–{formatNumber(Math.min(page * pageSize, total))} of {formatNumber(total)} {noun}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" icon={ChevronLeft} disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <span className="tabular">
          Page {page} of {pages}
        </span>
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          Next <ChevronRight aria-hidden className="size-4" />
        </Button>
      </div>
    </nav>
  );
}
