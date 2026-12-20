import { useCallback, useEffect, useState } from 'react';

/**
 * Data for one screen. It is loaded again when `load` changes, and an answer that comes too late is ignored.
 * @template T
 * @param {((signal: AbortSignal) => Promise<T>)|null} load  Must be stable (`useCallback`). `null` loads nothing.
 * @returns {{ data: T|null, error: any, isLoading: boolean, reload: () => void }}
 */
export function useLoad(load) {
  const [round, setRound] = useState(0);
  const [state, setState] = useState({ load: null, round: 0, data: null, error: null });

  useEffect(() => {
    if (!load) return undefined;
    const controller = new AbortController();
    const finish = (result) => !controller.signal.aborted && setState({ load, round, data: null, error: null, ...result });
    load(controller.signal).then(
      (data) => finish({ data }),
      (error) => finish({ error }),
    );
    return () => controller.abort();
  }, [load, round]);

  const isCurrent = state.load === load && state.round === round;
  return {
    // While the same data is loaded again, the old data stays on the screen.
    data: state.load === load ? state.data : null,
    error: isCurrent ? state.error : null,
    isLoading: load !== null && !isCurrent,
    reload: useCallback(() => setRound((n) => n + 1), []),
  };
}
