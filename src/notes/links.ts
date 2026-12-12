/**
 * Wikilink resolution, Obsidian-compatible in spirit:
 *  - [[Folder/Name]] matches a note whose path ends with "Folder/Name.md".
 *  - [[Name]] matches any note named "Name.md"; when several exist, the shortest path wins,
 *    then alphabetical — deterministic so the graph never flips between runs.
 *  - Matching is case-insensitive and Unicode-normalized (NFC).
 */
function key(s: string): string {
  return s.normalize('NFC').toLowerCase();
}

export function stripMd(path: string): string {
  return path.toLowerCase().endsWith('.md') ? path.slice(0, -3) : path;
}

export class LinkResolver {
  private byName = new Map<string, string[]>();
  private byPath = new Map<string, string>();

  constructor(paths: Iterable<string>) {
    for (const p of paths) {
      const noExt = key(stripMd(p));
      this.byPath.set(noExt, p);
      const name = noExt.slice(noExt.lastIndexOf('/') + 1);
      const list = this.byName.get(name) ?? [];
      list.push(p);
      this.byName.set(name, list);
    }
    for (const list of this.byName.values()) list.sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  }

  resolve(target: string): string | null {
    const t = key(stripMd(target.trim().replace(/^\/+/, '')));
    if (!t) return null;
    if (this.byPath.has(t)) return this.byPath.get(t)!;
    const name = t.slice(t.lastIndexOf('/') + 1);
    const candidates = this.byName.get(name);
    if (!candidates) return null;
    if (!t.includes('/')) return candidates[0] ?? null;
    return candidates.find((p) => key(stripMd(p)).endsWith('/' + t)) ?? null;
  }

  /** Shortest link text that unambiguously resolves to `path` (name alone if unique). */
  linkTextFor(path: string): string {
    const noExt = stripMd(path);
    const name = noExt.slice(noExt.lastIndexOf('/') + 1);
    const candidates = this.byName.get(key(name));
    return candidates && candidates.length > 1 && candidates[0] !== path ? noExt : name;
  }
}
