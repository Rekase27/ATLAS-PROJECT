/**
 * Frontmatter: a YAML block delimited by "---" lines at the very top of a note.
 * ATLAS parses a deliberately small, safe subset (no YAML library):
 *   key: value            → string
 *   key: [a, b]           → string[]
 *   key:                  → string[] from following "  - item" lines
 * Anything else is reported in `errors` and left untouched in the file.
 */
export type FrontmatterValue = string | string[];

export interface SplitNote {
  /** Raw frontmatter text without delimiters, or null if none. */
  raw: string | null;
  /** Markdown body after the frontmatter block. */
  body: string;
  /** Offset in the original text where the body starts. */
  bodyOffset: number;
}

const OPEN = /^---[ \t]*\r?\n/;
const CLOSE = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m;

export function splitFrontmatter(text: string): SplitNote {
  const open = OPEN.exec(text);
  if (!open) return { raw: null, body: text, bodyOffset: 0 };
  const rest = text.slice(open[0].length);
  const close = CLOSE.exec(rest);
  if (!close) return { raw: null, body: text, bodyOffset: 0 };
  const raw = rest.slice(0, close.index).replace(/\r?\n$/, '');
  const bodyOffset = open[0].length + close.index + close[0].length;
  return { raw, body: text.slice(bodyOffset), bodyOffset };
}

function unquote(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1);
  // The iPad keyboard's Smart Punctuation turns typed quotes into curly ones: accept those pairs too.
  if (t.length >= 2 && ((t[0] === '\u201c' && t.endsWith('\u201d')) || (t[0] === '\u2018' && t.endsWith('\u2019')))) return t.slice(1, -1);
  return t;
}

export function parseFrontmatter(raw: string | null): { data: Record<string, FrontmatterValue>; errors: string[] } {
  const data: Record<string, FrontmatterValue> = {};
  const errors: string[] = [];
  if (raw === null) return { data, errors };
  const lines = raw.split(/\r?\n/);
  let listKey: string | null = null;
  // Error line numbers refer to the file (line 1 is the opening ---).
  lines.forEach((line, i) => {
    if (line.trim() === '' || line.trimStart().startsWith('#')) return;
    const item = /^\s+-\s*(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const list = data[listKey];
      if (Array.isArray(list)) list.push(unquote(item[1] ?? ''));
      return;
    }
    const kv = /^([A-Za-z0-9_\-. ]+?)\s*:(?:\s+(.*)|\s*)$/.exec(line);
    if (!kv) {
      errors.push(`Line ${i + 2}: not understood: ${line.trim()}`);
      listKey = null;
      return;
    }
    const key = kv[1] as string;
    const value = (kv[2] ?? '').trim();
    if (value === '') {
      data[key] = [];
      listKey = key;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim();
      data[key] = inner === '' ? [] : inner.split(',').map(unquote).filter((s) => s !== '');
      listKey = null;
    } else {
      data[key] = unquote(value);
      listKey = null;
    }
  });
  return { data, errors };
}
