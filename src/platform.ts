import { probeOpfs } from './storage/opfs';

export interface PlatformReport {
  opfs: { available: boolean; reason?: string; mode?: 'stream' | 'worker' };
  persisted: boolean | null; // null = API unavailable
  standalone: boolean; // launched from the Home Screen
  quota: { usage: number; quota: number } | null;
  webLocks: boolean;
}

export async function getPlatformReport(): Promise<PlatformReport> {
  const storage = navigator.storage;
  const persisted = storage?.persisted ? await storage.persisted() : null;
  const estimate = storage?.estimate ? await storage.estimate() : null;
  return {
    opfs: await probeOpfs(),
    persisted,
    standalone:
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    quota: estimate ? { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 } : null,
    webLocks: 'locks' in navigator,
  };
}

/** Asks the browser not to evict ATLAS data. Safari may decline outside Home Screen apps. */
export async function requestPersistence(): Promise<boolean | null> {
  return navigator.storage?.persist ? navigator.storage.persist() : null;
}
