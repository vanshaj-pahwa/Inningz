'use client';

import { useEffect, useRef } from 'react';

/**
 * setInterval that only runs while the tab is visible. Coming back to the tab
 * runs the callback straight away if a tick was missed, so data is never stale
 * for long, and a hidden tab costs no battery or data.
 */
export function useVisibleInterval(callback: () => void, ms: number | null) {
  const saved = useRef(callback);
  saved.current = callback;

  useEffect(() => {
    if (ms === null) return;
    let last = Date.now();
    const tick = () => {
      if (document.hidden) return;
      last = Date.now();
      saved.current();
    };
    const id = setInterval(tick, ms);
    const onVisible = () => {
      if (!document.hidden && Date.now() - last >= ms) tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ms]);
}
