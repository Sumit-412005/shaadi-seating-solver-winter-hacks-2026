import { CircleCheck, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

const NoticesContext = createContext(null);
const VISIBLE_MS = 5000;

/** Short confirmations at the edge of the screen. Errors are never shown here, because they must not disappear. */
export function NoticesProvider({ children }) {
  const [notices, setNotices] = useState([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id) => setNotices((list) => list.filter((notice) => notice.id !== id)), []);
  const notify = useCallback(
    (text) => {
      const id = nextId.current++;
      setNotices((list) => [...list.slice(-2), { id, text }]);
      setTimeout(() => dismiss(id), VISIBLE_MS);
    },
    [dismiss],
  );
  const value = useMemo(() => ({ notify }), [notify]);
  return (
    <NoticesContext value={value}>
      {children}
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-6 sm:items-end">
        {notices.map(({ id, text }) => (
          <div key={id} className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg">
            <CircleCheck aria-hidden className="size-4 shrink-0 text-brand-200" />
            <span>{text}</span>
            <button type="button" onClick={() => dismiss(id)} aria-label="Dismiss" className="rounded p-0.5 text-white/70 hover:text-white">
              <X aria-hidden className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </NoticesContext>
  );
}

/** @returns {(text: string) => void} */
export const useNotify = () => useContext(NoticesContext).notify;
