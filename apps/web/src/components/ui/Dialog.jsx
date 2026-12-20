import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

const PLACE = {
  centre: 'm-auto max-h-[min(90dvh,48rem)] w-[min(34rem,calc(100vw-2rem))] rounded-2xl',
  side: 'my-0 mr-0 ml-auto h-dvh max-h-dvh w-[min(27rem,100vw)] rounded-l-2xl',
};

/**
 * A window above the page. The browser keeps the keyboard inside it and closes it with Escape.
 * @param {{ title: string, onClose: () => void, place?: 'centre'|'side', footer?: import('react').ReactNode, children: import('react').ReactNode }} props
 */
export function Dialog({ title, onClose, place = 'centre', footer, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`bg-surface p-0 text-ink shadow-2xl ${PLACE[place]}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="flex h-full max-h-[inherit] flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-ink-soft hover:bg-plain-50">
            <X aria-hidden className="size-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </dialog>
  );
}
