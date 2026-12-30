import { useEffect, useState } from 'react';

/** Refresh stale UI at the nearest cutoff, including after a tab has been suspended. */
export function useDeadlineClock(deadlines: readonly (number | null)[]): number {
  const [now, setNow] = useState(Date.now);
  const next = deadlines.reduce<number>((min, end) =>
    end !== null && end > now ? Math.min(min, end) : min, Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const refresh = () => setNow(Date.now());
    const id = window.setTimeout(refresh, Math.max(0, Math.min(2_147_483_647, next - Date.now())));
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [next, now]);
  return now;
}
