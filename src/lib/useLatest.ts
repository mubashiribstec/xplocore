import { useCallback, useRef } from 'react';

/**
 * For screens that load what somebody chooses (a month, a day, a search): only
 * the latest question counts. An earlier answer that arrives late, or its
 * failure, becomes null, so it never appears under the new heading.
 */
export const useLatest = () => {
  const asked = useRef(0);
  return useCallback(async <T,>(answer: Promise<T>): Promise<T | null> => {
    const mine = ++asked.current;
    try { const r = await answer; return mine === asked.current ? r : null; }
    catch (e) { if (mine === asked.current) throw e; return null; }
  }, []);
};
