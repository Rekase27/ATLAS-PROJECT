import { describe, expect, it } from 'vitest';
import { matchShortcut } from '../../src/app/shortcuts';

const k = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; code: string }> = {}) => ({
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
    expect(matchShortcut(k('J', { metaKey: true, shiftKey: true }))).toBe('ask-claude');
  });
  it('ignores plain keys, wrong shift state and alt', () => {
    expect(matchShortcut(k('n'))).toBeNull();
    expect(matchShortcut(k('i', { metaKey: true }))).toBeNull();
    expect(matchShortcut(k('\\', { metaKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut(k('e', { metaKey: true, altKey: true, code: 'KeyE' }))).toBeNull();
  });
  it('answers ⌥⌘N and ⌥⌘O, which Safari tabs cannot take, even when ⌥ changes the key to a symbol', () => {
    expect(matchShortcut(k('n', { metaKey: true, altKey: true }))).toBe('new-note');
    expect(matchShortcut(k('˜', { metaKey: true, altKey: true, code: 'KeyN' }))).toBe('new-note');
    expect(matchShortcut(k('ø', { metaKey: true, altKey: true, code: 'KeyO' }))).toBe('quick-open');
    expect(matchShortcut(k('ø', { metaKey: true, altKey: true, shiftKey: true, code: 'KeyO' }))).toBeNull();
  });
});
