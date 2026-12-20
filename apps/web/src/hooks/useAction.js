import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Something that the planner starts, such as saving a form: whether it is running, and its error.
 * A second click while it is running does nothing.
 * @template T
 * @param {(...args: any[]) => Promise<T>} action
 * @returns {{ run: (...args: any[]) => Promise<T|undefined>, isRunning: boolean, error: any, clearError: () => void }}
 *   `run` resolves to `undefined` after an error.
 */
export function useAction(action) {
  const [state, setState] = useState({ isRunning: false, error: null });
  const latest = useRef(action);
  const isRunning = useRef(false);
  useEffect(() => {
    latest.current = action;
  });

  const run = useCallback(async (...args) => {
    if (isRunning.current) return undefined;
    isRunning.current = true;
    setState({ isRunning: true, error: null });
    try {
      const result = await latest.current(...args);
      setState({ isRunning: false, error: null });
      return result;
    } catch (error) {
      setState({ isRunning: false, error });
      return undefined;
    } finally {
      isRunning.current = false;
    }
  }, []);
  const clearError = useCallback(() => setState((state) => ({ ...state, error: null })), []);
  return { ...state, run, clearError };
}
