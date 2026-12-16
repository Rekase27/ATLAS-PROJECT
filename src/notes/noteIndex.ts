import MiniSearch from 'minisearch';
import { findMentions, makeSnippet, searchableText, type Snippet } from '../search/text';
import { noteTitle } from '../vault/tree';
import type { Vault } from '../vault/vault';
import { LinkResolver } from './links';
import { parseNote, type ParsedNote } from './markdown';

export interface IndexedNote {
  path: string;
  hash: string;
  content: string;
  parsed: ParsedNote;
}

export interface SearchHit {
  path: string;
  score: number;
  terms: string[];
  snippet: Snippet | null;
}

export interface Mention {
  path: string;
  count: number;
  snippet: Snippet | null;
}

interface SearchDoc {
  id: string;
  title: string;
  path: string;
  tags: string;
  body: string;
}

function newSearch(): MiniSearch<SearchDoc> {
  return new MiniSearch<SearchDoc>({
    fields: ['title', 'path', 'tags', 'body'],
    storeFields: [],
    searchOptions: { boost: { title: 4, tags: 2, path: 1.5 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
  });
}

export interface ResolvedLink {
  from: string;
  to: string | null; // null = unresolved
  target: string;
  embed: boolean;
}

/**
 * Derived, disposable index of all notes: links, backlinks, tags, headings.
 * Always rebuildable from the Markdown files (build) and updated per note (update/remove).
 * Kept in memory for now; persistence to IndexedDB is a later performance task.
 */
export class NoteIndex {
  private notes = new Map<string, IndexedNote>();
  private resolverCache: LinkResolver | null = null;
  private search = newSearch();

  private toDoc(n: IndexedNote): SearchDoc {
    return { id: n.path, title: noteTitle(n.path), path: n.path, tags: n.parsed.tags.join(' '), body: searchableText(n.content) };
  }

  private put(path: string, content: string, hash: string): void {
    const entry = { path, hash, content, parsed: parseNote(content) };
    if (this.search.has(path)) this.search.discard(path);
    this.notes.set(path, entry);
    this.search.add(this.toDoc(entry));
  }

  /**
   * Reads every note and indexes it. Reads run 16 at a time: OPFS file access and hashing are asynchronous, and
   * one-at-a-time reads made opening a 5000-note vault take about 11 s (Milestone 10 budget: docs/RELEASE.md).
   * Notes are indexed in path order, as before.
   */
  static async build(vault: Vault, concurrency = 16): Promise<NoteIndex> {
    const index = new NoteIndex();
    const paths = await vault.listNotes();
    const snaps: (Awaited<ReturnType<Vault['read']>> | null)[] = new Array(paths.length).fill(null);
    let next = 0;
    const worker = async () => {
      while (next < paths.length) {
        const i = next++;
        const path = paths[i]!;
        try {
          snaps[i] = await vault.read(path);
        } catch (e) {
          console.warn(`Index: could not read ${path}`, e);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, paths.length) }, worker));
    for (const [i, snap] of snaps.entries()) if (snap) index.put(paths[i]!, snap.content, snap.hash);
    return index;
  }

  static fromEntries(entries: { path: string; content: string }[]): NoteIndex {
    const index = new NoteIndex();
    for (const e of entries) index.put(e.path, e.content, '');
    return index;
  }

  get paths(): string[] {
    return [...this.notes.keys()].sort();
  }

  get(path: string): IndexedNote | undefined {
    return this.notes.get(path);
  }

  get resolver(): LinkResolver {
    return (this.resolverCache ??= new LinkResolver(this.notes.keys()));
  }

  update(path: string, content: string, hash = ''): void {
    const isNew = !this.notes.has(path);
    this.put(path, content, hash);
    if (isNew) this.resolverCache = null;
  }

  remove(path: string): void {
    if (this.notes.delete(path)) {
      this.resolverCache = null;
      if (this.search.has(path)) this.search.discard(path);
    }
  }

  /** Full-text search over title, path, tags and body (prefix + light fuzzy, all terms required). */
  query(q: string, limit = 50): SearchHit[] {
    const query = q.trim();
    if (!query) return [];
    return this.search
      .search(query)
      .slice(0, limit)
      .map((r) => {
        const n = this.notes.get(r.id as string)!;
        return { path: n.path, score: r.score, terms: r.terms, snippet: makeSnippet(searchableText(n.content), [...r.terms, ...query.split(/\s+/)]) };
      });
  }

  /** Notes that mention this note's title in plain text without linking to it. */
  unlinkedMentions(path: string): Mention[] {
    const title = noteTitle(path);
    const linked = new Set(this.backlinks(path));
    const out: Mention[] = [];
    // Narrow with the search index (exact terms, all required), then confirm with an exact whole-word scan.
    const candidates = this.search.search(title, { fields: ['body'], prefix: false, fuzzy: false, combineWith: 'AND' });
    // Titles with no letters/digits are not tokenized by the search index: fall back to scanning every note.
    const pool = /[\p{L}\p{N}]/u.test(title) ? candidates.map((c) => this.notes.get(c.id as string)!) : [...this.notes.values()];
    for (const n of pool) {
      if (n.path === path || linked.has(n.path)) continue;
      const hits = findMentions(n.content, title);
      if (hits.length) out.push({ path: n.path, count: hits.length, snippet: makeSnippet(searchableText(n.content), [title]) });
    }
    return out.sort((a, b) => b.count - a.count || (a.path < b.path ? -1 : 1));
  }

  outgoing(path: string): ResolvedLink[] {
    const n = this.notes.get(path);
    if (!n) return [];
    return n.parsed.links
      .filter((l) => l.target)
      .map((l) => ({ from: path, to: this.resolver.resolve(l.target), target: l.target, embed: l.embed }));
  }

  /** Named relationships declared in this note's frontmatter. */
  relationsFrom(path: string): { name: string; to: string | null; target: string }[] {
    const n = this.notes.get(path);
    if (!n) return [];
    return n.parsed.relations.map((r) => ({ name: r.name, to: this.resolver.resolve(r.target), target: r.target }));
  }

  /** Named relationships other notes declare towards `path`, sorted by note then name. */
  relationsTo(path: string): { name: string; from: string }[] {
    const out: { name: string; from: string }[] = [];
    for (const n of this.notes.values()) {
      if (n.path === path) continue;
      for (const r of n.parsed.relations) if (this.resolver.resolve(r.target) === path) out.push({ name: r.name, from: n.path });
    }
    return out.sort((a, b) => (a.from === b.from ? (a.name < b.name ? -1 : 1) : a.from < b.from ? -1 : 1));
  }

  /** Notes linking to `path`, each listed once, sorted. */
  backlinks(path: string): string[] {
    const out: string[] = [];
    for (const n of this.notes.values()) {
      if (n.path === path) continue;
      if (n.parsed.links.some((l) => l.target && this.resolver.resolve(l.target) === path)) out.push(n.path);
    }
    return out.sort();
  }

  /** All tags with the notes that carry them. */
  tags(): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const n of this.notes.values()) for (const t of n.parsed.tags) map.set(t, [...(map.get(t) ?? []), n.path]);
    return new Map([...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
  }
}
