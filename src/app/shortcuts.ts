export type Command = 'new-note' | 'toggle-sidebar' | 'toggle-inspector' | 'open-settings' | 'toggle-mode' | 'quick-open' | 'search' | 'ask-claude';

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Hardware-keyboard shortcuts. ⌘ on Apple keyboards; Ctrl accepted elsewhere. */
export const SHORTCUTS: { command: Command; key: string; shift?: boolean; label: string }[] = [
  { command: 'new-note', key: 'n', label: '⌘N' },
  { command: 'toggle-sidebar', key: '\\', label: '⌘\\' },
  { command: 'toggle-inspector', key: 'i', shift: true, label: '⇧⌘I' },
  { command: 'open-settings', key: ',', label: '⌘,' },
  { command: 'toggle-mode', key: 'e', label: '⌘E' },
  { command: 'quick-open', key: 'o', label: '⌘O' },
  { command: 'search', key: 'f', shift: true, label: '⇧⌘F' },
  { command: 'ask-claude', key: 'j', shift: true, label: '⇧⌘J' },
];

export function matchShortcut(e: KeyLike): Command | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const key = e.key.toLowerCase();
  for (const s of SHORTCUTS) {
    if (s.key === key && Boolean(s.shift) === e.shiftKey) return s.command;
  }
  return null;
}

export function shortcutLabel(command: Command): string {
  return SHORTCUTS.find((s) => s.command === command)?.label ?? '';
}
