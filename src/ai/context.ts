import type { NoteIndex } from '../notes/noteIndex';

/**
 * Notes connected to any selected note — outgoing links, backlinks and frontmatter relationships in both
 * directions — that are not selected yet. Never more than that: the user ticks what to add.
 */
export function linkedCandidates(index: NoteIndex, selected: string[]): string[] {
  if (selected.length === 0) return [];
  const exists = new Set(index.paths);
  const chosen = new Set(selected);
  const out = new Set<string>();
  const add = (p: string | null) => {
    if (p && exists.has(p) && !chosen.has(p)) out.add(p);
  };
  for (const p of selected) {
    for (const l of index.outgoing(p)) add(l.to);
    for (const b of index.backlinks(p)) add(b);
    for (const r of index.relationsFrom(p)) add(r.to);
    for (const r of index.relationsTo(p)) add(r.from);
  }
  return [...out].sort();
}
