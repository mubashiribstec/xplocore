import { useCallback, useRef, useState } from 'react';

/**
 * Wrap an async handler so it cannot run twice at once (double clicks) and
 * expose a `busy` flag for disabling the button.
 */
export function useAsyncAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>): [(...args: A) => Promise<R | undefined>, boolean] {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const latest = useRef(fn);
  latest.current = fn;
  const run = useCallback(async (...args: A) => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    try { return await latest.current(...args); }
    finally { running.current = false; setBusy(false); }
  }, []);
  return [run, busy];
}
