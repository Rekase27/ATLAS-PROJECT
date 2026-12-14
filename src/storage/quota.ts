export type StorageLevel = 'ok' | 'high' | 'critical';

/** Fired on window after a storage check finds room again; failed autosaves retry on it. */
export const STORAGE_OK_EVENT = 'atlas:storage-ok';

export function storageLevel(usage: number, quota: number): StorageLevel {
  if (!(quota > 0)) return 'ok';
  const r = usage / quota;
  return r >= 0.95 ? 'critical' : r >= 0.8 ? 'high' : 'ok';
}

export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { name?: unknown; code?: unknown };
  return err.name === 'QuotaExceededError' || (typeof DOMException !== 'undefined' && e instanceof DOMException && err.code === 22);
}
