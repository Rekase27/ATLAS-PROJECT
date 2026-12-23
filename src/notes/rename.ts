import { parseCanvas, retargetFile, serializeCanvas } from '../canvas/model';
import type { Vault } from '../vault/vault';
import { LinkResolver, stripMd } from './links';
import { rewriteLinks } from './markdown';
import type { NoteIndex } from './noteIndex';

export interface RenamePlan {
  from: string;
  to: string;
  /** Notes (by current path) whose links would be rewritten, with link counts. */
  affected: { path: string; links: number }[];
}

function referrers(index: NoteIndex, from: string): { path: string; links: number }[] {
  const out: { path: string; links: number }[] = [];
  for (const path of index.paths) {
    const n = index.get(path)!;
    const count = [...n.parsed.links, ...n.parsed.relations].filter((l) => l.target && index.resolver.resolve(l.target) === from).length;
    if (count) out.push({ path, links: count });
  }
  return out;
}

export function planRename(index: NoteIndex, from: string, to: string): RenamePlan {
  return { from, to, affected: referrers(index, from) };
}

export interface RenameResult {
  updated: string[];
  /** Canvas files whose note cards were pointed at the new path. */
  canvases: string[];
  /** Notes that changed while renaming; their link edits were written to conflict copies instead. */
  conflicts: { path: string; conflictPath: string }[];
  failed: { path: string; error: string }[];
}

/**
 * Renames a note and (optionally) rewrites links pointing to it.
 * The rename itself refuses to overwrite. Link edits go through Vault.save with each note's
 * hash, so a note edited concurrently is never overwritten — a conflict copy is written instead.
 */
export async function applyRename(vault: Vault, index: NoteIndex, plan: RenamePlan, updateLinks: boolean): Promise<RenameResult> {
  const result: RenameResult = { updated: [], canvases: [], conflicts: [], failed: [] };
  const oldResolver = index.resolver;
  await vault.rename(plan.from, plan.to);

  const newPaths = index.paths.map((p) => (p === plan.from ? plan.to : p));
  const newResolver = new LinkResolver(newPaths);
  await retargetCanvases(vault, plan.from, plan.to, result);
  if (!updateLinks) return result;

  for (const { path: oldPath } of plan.affected) {
    const path = oldPath === plan.from ? plan.to : oldPath;
    try {
      const snap = await vault.read(path);
      const { text, changed } = rewriteLinks(snap.content, (l) => {
        if (oldResolver.resolve(l.target) !== plan.from) return null;
        // Keep the author's style: path-style links stay path-style.
        return l.target.includes('/') ? stripMd(plan.to) : newResolver.linkTextFor(plan.to);
      });
      if (!changed) continue;
      const saved = await vault.save(path, text, snap.hash);
      if (saved.status === 'conflict') result.conflicts.push({ path, conflictPath: saved.conflictPath });
      else result.updated.push(path);
    } catch (e) {
      result.failed.push({ path, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}

/**
 * Canvas cards reference notes by path. They are layout pointers, not knowledge links, so they
 * always follow a rename. Files with parse errors are left untouched.
 */
async function retargetCanvases(vault: Vault, from: string, to: string, result: RenameResult): Promise<void> {
  for (const path of await vault.listCanvases()) {
    try {
      const snap = await vault.readCanvas(path);
      const parsed = parseCanvas(snap.content);
      if (parsed.errors.length) continue;
      const { doc, changed } = retargetFile(parsed.doc, from, to);
      if (!changed) continue;
      const saved = await vault.saveCanvas(path, serializeCanvas(doc), snap.hash);
      if (saved.status === 'conflict') result.conflicts.push({ path, conflictPath: saved.conflictPath });
      else result.canvases.push(path);
    } catch (e) {
      result.failed.push({ path, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

// ── Folders ──────────────────────────────────────────────────────

export interface FolderRenamePlan {
  from: string;
  to: string;
  /** Notes inside the folder, old path → new path. */
  moves: { from: string; to: string }[];
  /** Notes (by current path) with links to any note in the folder, with link counts. */
  affected: { path: string; links: number }[];
}

export function planFolderRename(index: NoteIndex, from: string, to: string): FolderRenamePlan {
  const moves = index.paths.filter((p) => p.startsWith(`${from}/`)).map((p) => ({ from: p, to: to + p.slice(from.length) }));
  const moved = new Set(moves.map((m) => m.from));
  const affected: { path: string; links: number }[] = [];
  for (const path of index.paths) {
    const n = index.get(path)!;
    const count = [...n.parsed.links, ...n.parsed.relations].filter((l) => {
      const r = l.target ? index.resolver.resolve(l.target) : null;
      return r !== null && moved.has(r);
    }).length;
    if (count) affected.push({ path, links: count });
  }
  return { from, to, moves, affected };
}

/**
 * Moves a folder with everything in it (refusing to overwrite anything), points canvas cards at the new paths and
 * (optionally) rewrites links to the moved notes. Link edits go through Vault.save with each note's hash, like a
 * note rename: a note edited meanwhile gets a conflict copy instead of being overwritten.
 */
export async function applyFolderRename(vault: Vault, index: NoteIndex, plan: FolderRenamePlan, updateLinks: boolean): Promise<RenameResult> {
  const result: RenameResult = { updated: [], canvases: [], conflicts: [], failed: [] };
  const oldResolver = index.resolver;
  await vault.moveFolder(plan.from, plan.to);
  const map = new Map(plan.moves.map((m) => [m.from, m.to]));
  const newPath = (p: string) => map.get(p) ?? p;
  const newResolver = new LinkResolver(index.paths.map(newPath));

  for (const path of await vault.listCanvases()) {
    try {
      const snap = await vault.readCanvas(path);
      const parsed = parseCanvas(snap.content);
      if (parsed.errors.length) continue;
      let doc = parsed.doc;
      let changed = false;
      for (const m of plan.moves) {
        const r = retargetFile(doc, m.from, m.to);
        doc = r.doc;
        if (r.changed) changed = true;
      }
      if (!changed) continue;
      const saved = await vault.saveCanvas(path, serializeCanvas(doc), snap.hash);
      if (saved.status === 'conflict') result.conflicts.push({ path, conflictPath: saved.conflictPath });
      else result.canvases.push(path);
    } catch (e) {
      result.failed.push({ path, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!updateLinks) return result;

  for (const { path: oldPath } of plan.affected) {
    const path = newPath(oldPath);
    try {
      const snap = await vault.read(path);
      const { text, changed } = rewriteLinks(snap.content, (l) => {
        const target = oldResolver.resolve(l.target);
        const to = target ? map.get(target) : undefined;
        if (!to) return null;
        return l.target.includes('/') ? stripMd(to) : newResolver.linkTextFor(to);
      });
      if (!changed) continue;
      const saved = await vault.save(path, text, snap.hash);
      if (saved.status === 'conflict') result.conflicts.push({ path, conflictPath: saved.conflictPath });
      else result.updated.push(path);
    } catch (e) {
      result.failed.push({ path, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}
