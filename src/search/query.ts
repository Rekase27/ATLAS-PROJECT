/**
 * Search operators, typed into the search box alongside ordinary words:
 *   tag:name or #name   notes with that tag (or a tag nested under it, like name/sub)
 *   path:folder         notes whose path contains this (folder or file name); path:"My folder" for spaces
 *   "exact words"       these words next to each other, in this order
 *   -word               leave out notes containing this word
 * Everything else is searched as before (all words, prefixes, small typos forgiven).
 */
export interface ParsedQuery {
  words: string;
  phrases: string[];
  tags: string[];
  paths: string[];
  exclude: string[];
}

export function parseQuery(q: string): ParsedQuery {
  const out: ParsedQuery = { words: '', phrases: [], tags: [], paths: [], exclude: [] };
  const words: string[] = [];
  // A token: an operator with a quoted value, a quoted phrase, or a run of non-space characters.
  const re = /(-?)(tag:|path:|#)?"([^"]*)"?|(\S+)/giu;
  for (const m of q.matchAll(re)) {
    if (m[3] !== undefined) {
      const neg = m[1] === '-';
      const op = m[2]?.toLowerCase();
      const v = m[3].trim();
      if (!v) continue;
      if (op === 'tag:' || op === '#') out.tags.push(v.toLowerCase().replace(/^#/, ''));
      else if (op === 'path:') out.paths.push(v.toLowerCase());
      else if (neg) out.exclude.push(v.toLowerCase());
      else out.phrases.push(v);
      continue;
    }
    const t = m[4]!;
    const lower = t.toLowerCase();
    if (lower.startsWith('tag:') && t.length > 4) out.tags.push(lower.slice(4).replace(/^#/, ''));
    else if (lower.startsWith('path:') && t.length > 5) out.paths.push(lower.slice(5));
    else if (t.startsWith('#') && t.length > 1) out.tags.push(lower.slice(1));
    else if (t.startsWith('-') && t.length > 1) out.exclude.push(lower.slice(1));
    else words.push(t);
  }
  out.words = words.join(' ');
  return out;
}

export const hasFilters = (p: ParsedQuery) => p.phrases.length + p.tags.length + p.paths.length + p.exclude.length > 0;

export interface Filterable {
  path: string;
  tags: string[];
  /** The note's text as search sees it (markup removed). */
  text: string;
}

export function matchesFilters(p: ParsedQuery, n: Filterable): boolean {
  if (p.tags.some((t) => !n.tags.some((nt) => nt === t || nt.startsWith(`${t}/`)))) return false;
  const path = n.path.toLowerCase();
  if (p.paths.some((x) => !path.includes(x))) return false;
  if (!p.phrases.length && !p.exclude.length) return true;
  const text = n.text.toLowerCase().replace(/\s+/g, ' ');
  if (p.phrases.some((x) => !text.includes(x.toLowerCase().replace(/\s+/g, ' ')))) return false;
  if (p.exclude.some((x) => text.includes(x))) return false;
  return true;
}
