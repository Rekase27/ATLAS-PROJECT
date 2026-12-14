import { describe, expect, it } from 'vitest';
import { dismissReminder, readBackupState, recordChange, recordExport, relativeDays, reminderDays } from '../../src/backup/reminder';
import { isQuotaError, storageLevel } from '../../src/storage/quota';

const DAY = 86400000;
const NOW = new Date(2026, 11, 13, 12).getTime();

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('backup reminder', () => {
  it('stays quiet for an empty vault that was never exported', () => {
    const s = memStorage();
    expect(reminderDays(readBackupState(s), NOW, 0)).toBeNull();
  });
  it('reminds when never exported and the vault has notes and edits', () => {
    const s = memStorage();
    recordChange(NOW - 1000, s);
    expect(reminderDays(readBackupState(s), NOW, 3)).toBe(0);
  });
  it('reminds after 7+ days only if something changed since', () => {
    const s = memStorage();
    recordExport({ at: NOW - 9 * DAY, files: 3, bytes: 100 }, s);
    expect(reminderDays(readBackupState(s), NOW, 3)).toBeNull();
    recordChange(NOW - DAY, s);
    expect(reminderDays(readBackupState(s), NOW, 3)).toBe(9);
  });
  it('does not remind within 7 days', () => {
    const s = memStorage();
    recordExport({ at: NOW - 3 * DAY, files: 3, bytes: 100 }, s);
    recordChange(NOW - 1000, s);
    expect(reminderDays(readBackupState(s), NOW, 3)).toBeNull();
  });
  it('can be dismissed for 24 hours', () => {
    const s = memStorage();
    recordExport({ at: NOW - 9 * DAY, files: 3, bytes: 100 }, s);
    recordChange(NOW - DAY, s);
    dismissReminder(NOW, s);
    expect(reminderDays(readBackupState(s), NOW + 23 * 3600000, 3)).toBeNull();
    expect(reminderDays(readBackupState(s), NOW + 25 * 3600000, 3)).toBe(10);
  });
  it('survives corrupt stored values', () => {
    const s = memStorage();
    s.setItem('atlas.backup.lastExport', '{oops');
    s.setItem('atlas.backup.lastChange', 'NaN');
    expect(readBackupState(s)).toEqual({ lastExport: null, lastChange: null, dismissedUntil: null });
  });
  it('describes relative days', () => {
    expect(relativeDays(NOW - 1000, NOW)).toBe('today');
    expect(relativeDays(NOW - DAY - 1000, NOW)).toBe('1 day ago');
    expect(relativeDays(NOW - 9 * DAY, NOW)).toBe('9 days ago');
  });
});

describe('storage quota', () => {
  it('grades usage', () => {
    expect(storageLevel(79, 100)).toBe('ok');
    expect(storageLevel(80, 100)).toBe('high');
    expect(storageLevel(95, 100)).toBe('critical');
    expect(storageLevel(5, 0)).toBe('ok');
  });
  it('recognises quota errors', () => {
    expect(isQuotaError(new DOMException('x', 'QuotaExceededError'))).toBe(true);
    expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true);
    expect(isQuotaError(new Error('x'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });
});
