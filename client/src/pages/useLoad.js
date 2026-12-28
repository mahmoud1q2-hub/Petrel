import { useCallback, useEffect, useState } from 'react';

/**
 * Load data on mount (and whenever deps change).
 * Pass { every: ms } to refresh quietly in the background while the tab is visible.
 * Returns { data, error, loading, updatedAt, reload }.
 */
export function useLoad(fn, deps = [], { every } = {}) {
  const [state, setState] = useState({ data: null, error: '', loading: true, updatedAt: null });

  const run = useCallback((silent = false) => {
    if (!silent) setState((s) => ({ ...s, loading: true, error: '' }));
    return fn()
      .then((data) => setState({ data, error: '', loading: false, updatedAt: new Date() }))
      .catch((e) => setState((s) => (silent ? s : { data: null, error: e.message, loading: false, updatedAt: null })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => { run(); }, [run]);

  useEffect(() => {
    if (!every) return undefined;
    const t = setInterval(() => { if (!document.hidden) run(true); }, every);
    return () => clearInterval(t);
  }, [run, every]);

  return { ...state, reload: () => run(), refresh: () => run(true) };
}
