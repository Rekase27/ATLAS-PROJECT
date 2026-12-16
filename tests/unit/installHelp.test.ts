import { describe, expect, it } from 'vitest';
import { storageFixKind } from '../../src/app/installHelp';

describe('storageFixKind', () => {
  it('asks for an update when Safari lacks the file APIs', () => {
    expect(storageFixKind('navigator.storage.getDirectory is unavailable', false)).toBe('update');
    expect(storageFixKind('FileSystemFileHandle.createWritable is unavailable', true)).toBe('update');
  });
  it('sends a framed page to its own tab', () => {
    expect(storageFixKind('storage is blocked (private browsing?) — SecurityError', true)).toBe('own-tab');
  });
  it('otherwise walks through Private Browsing, cookies and Lockdown Mode', () => {
    expect(storageFixKind('storage is blocked (private browsing?) — SecurityError', false)).toBe('unblock');
    expect(storageFixKind(undefined, false)).toBe('unblock');
  });
});
