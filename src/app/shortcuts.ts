export type Command = 'new-note' | 'toggle-sidebar' | 'toggle-inspector' | 'open-settings' | 'toggle-mode' | 'quick-open' | 'search' | 'ask-claude';

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** Physical key (e.g. "KeyN"). ⌥ turns e.key into a symbol on Apple keyboards, so ⌥ combos match on this. */
  code?: string;
}

/** Hardware-keyboard shortcuts. ⌘ on Apple keyboards; Ctrl accepted elsewhere. */
export const SHORTCUTS: { command: Command; key: string; shift?: boolean; label: string; altLabel?: string }[] = [
  { command: 'new-note', key: 'n', label: '⌘N', altLabel: '⌥⌘N' },
  { command: 'toggle-sidebar', key: '\\', label: '⌘\\' },
  { command: 'toggle-inspector', key: 'i', shift: true, label: '⇧⌘I' },
  { command: 'open-settings', key: ',', label: '⌘,' },
  { command: 'toggle-mode', key: 'e', label: '⌘E' },
  { command: 'quick-open', key: 'o', label: '⌘O', altLabel: '⌥⌘O' },
  { command: 'search', key: 'f', shift: true, label: '⇧⌘F' },
  { command: 'ask-claude', key: 'j', shift: true, label: '⇧⌘J' },
];

/**
 * Safari in a browser tab may keep ⌘N (new window) and ⌘O for itself, so those two commands also answer
 * to ⌥⌘N and ⌥⌘O. Every other ⌥ combination is ignored.
 */
export function matchShortcut(e: KeyLike): Command | null {
  if (!(e.metaKey || e.ctrlKey)) return null;
  const key = e.key.toLowerCase();
  for (const s of SHORTCUTS) {
    if (Boolean(s.shift) !== e.shiftKey) continue;
    if (!e.altKey && s.key === key) return s.command;
    if (e.altKey && s.altLabel && (s.key === key || e.code === `Key${s.key.toUpperCase()}`)) return s.command;
  }
  return null;
}

export function shortcutLabel(command: Command): string {
  return SHORTCUTS.find((s) => s.command === command)?.label ?? '';
}
