import { describe, expect, it } from 'vitest';
import { matchShortcut } from '../../src/app/shortcuts';

const k = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe('matchShortcut', () => {
  it('matches ⌘ and Ctrl combos', () => {
    expect(matchShortcut(k('n', { metaKey: true }))).toBe('new-note');
    expect(matchShortcut(k('N', { ctrlKey: true }))).toBe('new-note');
    expect(matchShortcut(k('\\', { metaKey: true }))).toBe('toggle-sidebar');
    expect(matchShortcut(k('I', { metaKey: true, shiftKey: true }))).toBe('toggle-inspector');
    expect(matchShortcut(k(',', { metaKey: true }))).toBe('open-settings');
  });
  it('ignores plain keys, wrong shift state and alt', () => {
    expect(matchShortcut(k('n'))).toBeNull();
    expect(matchShortcut(k('i', { metaKey: true }))).toBeNull();
    expect(matchShortcut(k('n', { metaKey: true, altKey: true }))).toBeNull();
  });
});
