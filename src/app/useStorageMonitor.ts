import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_OK_EVENT, storageLevel, type StorageLevel } from '../storage/quota';

const INTERVAL_MS = 600000;

/** Watches navigator.storage.estimate(): at launch, on demand, and at most every 10 minutes while in use. */
export function useStorageMonitor(): { level: StorageLevel; pct: number | null; check: () => Promise<void> } {
  const [state, setState] = useState<{ level: StorageLevel; pct: number | null }>({ level: 'ok', pct: null });
  const last = useRef(0);

  const check = useCallback(async () => {
    last.current = Date.now();
    const est = await navigator.storage?.estimate?.().catch(() => null);
    if (!est || !est.quota) {
      setState({ level: 'ok', pct: null });
      window.dispatchEvent(new Event(STORAGE_OK_EVENT));
      return;
    }
    const usage = est.usage ?? 0;
    const level = storageLevel(usage, est.quota);
    setState({ level, pct: Math.round((usage / est.quota) * 100) });
    if (level !== 'critical') window.dispatchEvent(new Event(STORAGE_OK_EVENT));
  }, []);

  useEffect(() => {
    void check();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last.current > INTERVAL_MS) void check();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void check();
    }, INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [check]);

  return { ...state, check };
}
