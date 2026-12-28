import MiniSearch from 'minisearch';
import { hasFilters, matchesFilters, parseQuery } from '../search/query';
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

/**
 * Notes longer than this are indexed for search by their distinct words only. Which notes match is unchanged
 * (snippets come from the note itself); the score no longer counts repeats. For a 500,000-character spec this cuts
 * the time to index it from about 75 ms to a few, which matters because it happens after every edit.
 */
const DISTINCT_FROM = 50000;

/** Each word once, split the way MiniSearch splits text (spaces and punctuation), first spelling kept. */
export function distinctWords(text: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of text.split(/[\n\r\p{Z}\p{P}]+/u)) {
    if (!w) continue;
    const k = w.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(w);
    }
  }
  return out.join(' ');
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

/** Version of the on-disk index cache format; bump it whenever IndexedNote or parsing changes. */
const CACHE_VERSION = 1;

/**
 * Derived, disposable index of all notes: links, backlinks, tags, headings.
 * Always rebuildable from the Markdown files (build) and updated per note (update/remove).
 * A copy is cached in `.atlas/index-cache.json` so a large vault opens at once; the cache is only ever a head start,
 * replaced by a fresh build from the files on every launch (see App).
 */
export class NoteIndex {
  private notes = new Map<string, IndexedNote>();
  private resolverCache: LinkResolver | null = null;
  private search = newSearch();
  /** Paths changed through update/remove since startJournal(): replayed onto a fresh build that replaces this index. */
  private journal: Set<string> | null = null;
  /**
   * Notes whose search entry is out of date. Re-indexing a note for search costs about 0.2 ms per 1,000 characters,
   * which for a very long note (a 500,000-character spec) froze typing on every autosave. update() therefore
   * refreshes links, tags and headings at once and the search entry once edits pause (or before any search).
   */
  private searchPending = new Set<string>();
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  /** Called after search entries were brought up to date in the background, e.g. to refresh unlinked mentions. */
  onSearchUpdated: (() => void) | null = null;
  static SEARCH_DELAY_MS = 1500;

  private toDoc(n: IndexedNote): SearchDoc {
    const text = searchableText(n.content);
    return { id: n.path, title: noteTitle(n.path), path: n.path, tags: n.parsed.tags.join(' '), body: text.length > DISTINCT_FROM ? distinctWords(text) : text };
  }

  private put(path: string, content: string, hash: string, deferSearch = false): void {
    const entry = { path, hash, content, parsed: parseNote(content) };
    this.notes.set(path, entry);
    if (deferSearch) {
      this.searchPending.add(path);
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        this.searchTimer = null;
        if (this.flushSearch()) this.onSearchUpdated?.();
      }, NoteIndex.SEARCH_DELAY_MS);
      return;
    }
    this.searchPending.delete(path);
    if (this.search.has(path)) this.search.discard(path);
    this.search.add(this.toDoc(entry));
  }

  /** Brings deferred search entries up to date. Returns whether there was anything to do. */
  flushSearch(): boolean {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if (!this.searchPending.size) return false;
    for (const path of this.searchPending) {
      if (this.search.has(path)) this.search.discard(path);
      const n = this.notes.get(path);
      if (n) this.search.add(this.toDoc(n));
    }
    this.searchPending.clear();
    return true;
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
    for (const [i, snap] of snaps.entries()) {
      if (snap) index.put(paths[i]!, snap.content, snap.hash);
      // Indexing is synchronous work; yield now and then so a background rebuild never freezes typing or scrolling.
      if (i % 250 === 249) await new Promise((r) => setTimeout(r, 0));
    }
    return index;
  }

  static fromEntries(entries: { path: string; content: string }[]): NoteIndex {
    const index = new NoteIndex();
    for (const e of entries) index.put(e.path, e.content, '');
    return index;
  }

  /** Serialized for `.atlas/index-cache.json`: the note text and hash per path; parsing is redone on load. */
  toCache(): string {
    return JSON.stringify({ v: CACHE_VERSION, notes: [...this.notes.values()].map((n) => [n.path, n.hash, n.content]) });
  }

  /** An index from a cache file, or null if the file is missing, damaged or from another format version. */
  static fromCache(text: string | null): NoteIndex | null {
    if (!text) return null;
    try {
      const data = JSON.parse(text) as { v?: unknown; notes?: unknown };
      if (data.v !== CACHE_VERSION || !Array.isArray(data.notes)) return null;
      const index = new NoteIndex();
      for (const row of data.notes) {
        if (!Array.isArray(row) || row.length !== 3 || !row.every((x) => typeof x === 'string')) return null;
        index.put(row[0] as string, row[2] as string, row[1] as string);
      }
      return index;
    } catch {
      return null;
    }
  }

  startJournal(): void {
    this.journal = new Set();
  }

  /** Paths changed since the last call (or since startJournal); journaling continues. */
  takeJournal(): string[] {
    const paths = [...(this.journal ?? [])];
    if (this.journal) this.journal = new Set();
    return paths;
  }

  /** Re-reads the given notes from the vault (or drops them if gone), e.g. edits made while this index was built. */
  async refresh(vault: Vault, paths: string[]): Promise<void> {
    for (const path of paths) {
      try {
        const snap = await vault.read(path);
        this.update(path, snap.content, snap.hash);
      } catch {
        this.remove(path);
      }
    }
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
    this.journal?.add(path);
    const isNew = !this.notes.has(path);
    this.put(path, content, hash, true);
    if (isNew) this.resolverCache = null;
  }

  remove(path: string): void {
    this.journal?.add(path);
    this.searchPending.delete(path);
    if (this.notes.delete(path)) {
      this.resolverCache = null;
      if (this.search.has(path)) this.search.discard(path);
    }
  }

  /** Full-text search over title, path, tags and body (prefix + light fuzzy, all terms required). */
  query(q: string, limit = 50): SearchHit[] {
    const query = q.trim();
    if (!query) return [];
    this.flushSearch();
    const p = parseQuery(query);
    const marks = [...p.words.split(/\s+/), ...p.phrases];
    const hit = (n: IndexedNote, score: number, terms: string[]): SearchHit => ({ path: n.path, score, terms, snippet: makeSnippet(searchableText(n.content), [...terms, ...marks]) });
    const pass = (n: IndexedNote) => matchesFilters(p, { path: n.path, tags: n.parsed.tags, text: searchableText(n.content) });
    // The words to look up: the ordinary words, or else the words of the phrases (then checked as exact phrases).
    const lookup = p.words || p.phrases.join(' ');
    if (!lookup) {
      // Only filters (tag:, path:, -word): every note that passes, in path order.
      if (!hasFilters(p)) return [];
      const out: SearchHit[] = [];
      for (const path of [...this.notes.keys()].sort()) {
        const n = this.notes.get(path)!;
        if (!pass(n)) continue;
        out.push(hit(n, 0, []));
        if (out.length >= limit) break;
      }
      return out;
    }
    const results = this.search.search(lookup, p.phrases.length && !p.words ? { prefix: false, fuzzy: false } : {});
    const out: SearchHit[] = [];
    for (const r of results) {
      const n = this.notes.get(r.id as string)!;
      if (hasFilters(p) && !pass(n)) continue;
      out.push(hit(n, r.score, r.terms));
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Notes that mention this note's title in plain text without linking to it. */
  unlinkedMentions(path: string): Mention[] {
    const title = noteTitle(path);
    const linked = new Set(this.backlinks(path));
    const out: Mention[] = [];
    // Another note's search entry may be waiting (the note's own never matters here: it is skipped below).
    for (const p of this.searchPending) if (p !== path) {
      this.flushSearch();
      break;
    }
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
