import { splitFrontmatter } from '../notes/frontmatter';
import { maskCode } from '../notes/markdown';

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Plain searchable text: body without frontmatter, Markdown punctuation softened. Code is kept (people search it). */
export function searchableText(content: string): string {
  return splitFrontmatter(content)
    .body.replace(/!?\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, t: string, a?: string) => a ?? t)
    .replace(/^ {0,3}#{1,6}(?=\s)/gm, ' ') // heading markers; #tags are kept
    .replace(/[*_`>~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

/** A short excerpt around the first occurrence of any term (case-insensitive). Rendered as text, never HTML. */
export function makeSnippet(text: string, terms: string[], radius = 60): Snippet | null {
  const usable = terms.filter((t) => t.length > 1).sort((a, b) => b.length - a.length);
  if (!usable.length) return null;
  const re = new RegExp(usable.map(escapeRegExp).join('|'), 'iu');
  const m = re.exec(text);
  if (!m) return null;
  const start = Math.max(0, m.index - radius);
  const end = Math.min(text.length, m.index + m[0].length + radius);
  return {
    before: (start > 0 ? '…' : '') + text.slice(start, m.index),
    match: m[0],
    after: text.slice(m.index + m[0].length, end) + (end < text.length ? '…' : ''),
  };
}

/**
 * Plain-text mentions of `title` in a note: whole-word, case-insensitive, outside code,
 * frontmatter and existing wikilinks.
 */
export function findMentions(content: string, title: string): number[] {
  if (title.trim().length < 2) return [];
  const split = splitFrontmatter(content);
  const masked = (' '.repeat(split.bodyOffset) + maskCode(content).slice(split.bodyOffset)).replace(/!?\[\[[^\[\]\n]+?\]\]/g, (s) =>
    ' '.repeat(s.length),
  );
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(title.normalize('NFC'))}(?![\\p{L}\\p{N}_])`, 'giu');
  return [...masked.normalize('NFC').matchAll(re)].map((m) => m.index);
}
