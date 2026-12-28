/**
 * Which AI the Ask panel hands notes to. ATLAS never sends anything itself: it opens the AI's own site or app with
 * the message filled in (where the AI supports that), or copies the message and opens the AI so it can be pasted,
 * or hands it to the iPad Share sheet, where any installed AI app can take it.
 */
export type AssistantId = 'share' | 'claude' | 'chatgpt' | 'gemini' | 'perplexity' | 'copilot' | 'custom' | 'copy';

export interface AssistantChoice {
  id: AssistantId;
  /** For 'custom': the name to show, and the web address to open (with %s where the message goes, if it can take one). */
  customName?: string;
  customUrl?: string;
}

interface Known {
  id: Exclude<AssistantId, 'custom'>;
  name: string;
  /** Opens a new chat with the message already typed in. */
  prefill?: string;
  /** Opens the AI; the message is copied to paste. */
  open?: string;
}

/** Addresses checked December 2026: ChatGPT, Perplexity and Copilot fill in ?q=; Claude and Gemini do not, so they are copied. */
export const KNOWN: Known[] = [
  { id: 'share', name: 'Any app (Share sheet)' },
  { id: 'claude', name: 'Claude', open: 'https://claude.ai/new' },
  { id: 'chatgpt', name: 'ChatGPT', prefill: 'https://chatgpt.com/?q=%s' },
  { id: 'gemini', name: 'Gemini', open: 'https://gemini.google.com/app' },
  { id: 'perplexity', name: 'Perplexity', prefill: 'https://www.perplexity.ai/search?q=%s' },
  { id: 'copilot', name: 'Copilot', prefill: 'https://copilot.microsoft.com/?q=%s' },
  { id: 'copy', name: 'Copy only' },
];

/** Longer addresses than this are not filled in (sites and browsers cut them); the message is copied instead. */
export const MAX_URL = 7000;

export type Handoff = { kind: 'share' } | { kind: 'copy' } | { kind: 'open'; url: string; copy: boolean };

export function isValidCustomUrl(url: string): boolean {
  try {
    const u = new URL(url.replace('%s', 'x'));
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** The AI's name for buttons and messages. */
export function assistantName(c: AssistantChoice): string {
  if (c.id === 'custom') return c.customName?.trim() || 'your AI';
  if (c.id === 'share' || c.id === 'copy') return 'your AI';
  return KNOWN.find((k) => k.id === c.id)!.name;
}

/** How to hand `text` to the chosen AI. */
export function handoff(c: AssistantChoice, text: string): Handoff {
  if (c.id === 'share') return { kind: 'share' };
  if (c.id === 'copy') return { kind: 'copy' };
  let prefill: string | undefined;
  let open: string | undefined;
  if (c.id === 'custom') {
    const url = c.customUrl?.trim() ?? '';
    if (!isValidCustomUrl(url)) return { kind: 'copy' };
    if (url.includes('%s')) prefill = url;
    else open = url;
  } else {
    const k = KNOWN.find((x) => x.id === c.id)!;
    prefill = k.prefill;
    open = k.open;
  }
  if (prefill) {
    const url = prefill.replace('%s', encodeURIComponent(text));
    if (url.length <= MAX_URL) return { kind: 'open', url, copy: false };
    // Too long to fill in: copy it and open a new chat to paste into.
    return { kind: 'open', url: prefill.replace(/[?&][^?&]*%s.*$/, ''), copy: true };
  }
  return { kind: 'open', url: open!, copy: true };
}

const KEY = 'atlas.ai.assistant';

export function loadAssistant(): AssistantChoice {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as AssistantChoice | null;
    if (v && (KNOWN.some((k) => k.id === v.id) || v.id === 'custom')) return v;
  } catch {
    /* private mode or bad data: the default */
  }
  return { id: 'share' };
}

export function saveAssistant(c: AssistantChoice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* not saved; the choice still applies now */
  }
}
