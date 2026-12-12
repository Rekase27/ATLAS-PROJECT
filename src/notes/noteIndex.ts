import type { Vault } from '../vault/vault';
import { LinkResolver } from './links';
import { parseNote, type ParsedNote } from './markdown';

export interface IndexedNote {
  path: string;
  hash: string;
  parsed: ParsedNote;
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

  static async build(vault: Vault): Promise<NoteIndex> {
    const index = new NoteIndex();
    for (const path of await vault.listNotes()) {
      try {
        const snap = await vault.read(path);
        index.notes.set(path, { path, hash: snap.hash, parsed: parseNote(snap.content) });
      } catch (e) {
        console.warn(`Index: could not read ${path}`, e);
      }
    }
    return index;
  }

  static fromEntries(entries: { path: string; content: string }[]): NoteIndex {
    const index = new NoteIndex();
    for (const e of entries) index.notes.set(e.path, { path: e.path, hash: '', parsed: parseNote(e.content) });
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
    this.notes.set(path, { path, hash, parsed: parseNote(content) });
    if (isNew) this.resolverCache = null;
  }

  remove(path: string): void {
    if (this.notes.delete(path)) this.resolverCache = null;
  }

  outgoing(path: string): ResolvedLink[] {
    const n = this.notes.get(path);
    if (!n) return [];
    return n.parsed.links
      .filter((l) => l.target)
      .map((l) => ({ from: path, to: this.resolver.resolve(l.target), target: l.target, embed: l.embed }));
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
