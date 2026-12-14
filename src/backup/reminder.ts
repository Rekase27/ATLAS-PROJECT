const KEYS = { lastExport: 'atlas.backup.lastExport', lastChange: 'atlas.backup.lastChange', dismissedUntil: 'atlas.backup.dismissedUntil' } as const;
const DAY = 86400000;
export const REMIND_AFTER_MS = 7 * DAY;

export interface ExportInfo {
  at: number;
  files: number;
  bytes: number;
}
export interface BackupState {
  lastExport: ExportInfo | null;
  lastChange: number | null;
  dismissedUntil: number | null;
}

/** Device-level backup bookkeeping (localStorage): cleared together with the vault if Safari evicts site data. */
const defaultStorage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

function num(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function readBackupState(storage: Storage | null = defaultStorage()): BackupState {
  let lastExport: ExportInfo | null = null;
  try {
    const raw = storage?.getItem(KEYS.lastExport);
    const v = raw ? (JSON.parse(raw) as Partial<ExportInfo>) : null;
    if (v && typeof v.at === 'number' && typeof v.files === 'number' && typeof v.bytes === 'number') lastExport = { at: v.at, files: v.files, bytes: v.bytes };
  } catch {
    lastExport = null;
  }
  return { lastExport, lastChange: num(storage?.getItem(KEYS.lastChange) ?? null), dismissedUntil: num(storage?.getItem(KEYS.dismissedUntil) ?? null) };
}

export function recordExport(info: ExportInfo, storage: Storage | null = defaultStorage()): void {
  storage?.setItem(KEYS.lastExport, JSON.stringify(info));
}
export function recordChange(now: number, storage: Storage | null = defaultStorage()): void {
  storage?.setItem(KEYS.lastChange, String(now));
}
export function dismissReminder(now: number, storage: Storage | null = defaultStorage()): void {
  storage?.setItem(KEYS.dismissedUntil, String(now + DAY));
}

/**
 * Days since the last export when a reminder should show (0 = never exported), otherwise null.
 * Shows only when something changed since the last export and it is older than 7 days.
 */
export function reminderDays(state: BackupState, now: number, noteCount: number): number | null {
  if (state.dismissedUntil !== null && now < state.dismissedUntil) return null;
  if (!state.lastExport) return noteCount > 0 ? 0 : null;
  if (now - state.lastExport.at < REMIND_AFTER_MS) return null;
  if (state.lastChange === null || state.lastChange <= state.lastExport.at) return null;
  return Math.floor((now - state.lastExport.at) / DAY);
}

export function relativeDays(at: number, now: number): string {
  const d = Math.floor((now - at) / DAY);
  return d <= 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`;
}
