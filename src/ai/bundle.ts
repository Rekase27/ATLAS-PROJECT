/** Builds the text ATLAS hands to the Claude app: the request, fixed instructions, then each selected note. */

export interface BundleNote {
  path: string;
  content: string;
}

export const INTRO_LINE = 'Use only the notes below. They are from my notes app, ATLAS. Each note starts with a "=== Note:" line.';
export const FORMAT_R_LINE =
  'Reply with the complete revised note inside one ```markdown code block, and put any comments outside that block.';

/** Above this many words the panel warns that the message may not fit in one Claude message. */
export const LONG_MESSAGE_WORDS = 60_000;

export function buildMessage(request: string, notes: BundleNote[], rewrite: boolean): string {
  const head = `${request.trim()}\n\n${INTRO_LINE}${rewrite ? `\n${FORMAT_R_LINE}` : ''}`;
  const body = notes.map((n) => `=== Note: ${n.path} ===\n${n.content}`).join('\n\n');
  return `${head}\n\n${body}`;
}

export function countWords(text: string): number {
  let n = 0;
  for (const t of text.split(/\s+/)) if (t) n++;
  return n;
}

export type StarterId = 'summarize' | 'ask' | 'connections' | 'improve';

export const STARTERS: { id: StarterId; label: string; text: string; rewrite: boolean }[] = [
  { id: 'summarize', label: 'Summarize', text: 'Summarize these notes.', rewrite: false },
  { id: 'ask', label: 'Ask', text: '', rewrite: false },
  { id: 'connections', label: 'Find connections', text: "What links these notes, and what's missing between them?", rewrite: false },
  {
    id: 'improve',
    label: 'Improve writing',
    text: 'Improve the writing of this note. Keep its meaning, links and frontmatter.',
    rewrite: true,
  },
];
