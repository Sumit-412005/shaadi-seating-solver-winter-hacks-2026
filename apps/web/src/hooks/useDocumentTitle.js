import { useEffect } from 'react';

/** @param {string} title */
export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = `${title} · Shaadi Seating Solver`;
  }, [title]);
}
