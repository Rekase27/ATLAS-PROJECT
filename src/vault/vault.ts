import { sha256 } from '../storage/hash';
import { ATLAS_DIR, TRASH_DIR, extname, isReserved, joinPath, normalizePath, splitPath } from '../storage/paths';
import { FileExistsError, type StorageAdapter } from '../storage/types';

export interface NoteSnapshot {
  path: string;
  content: string;
  hash: string; // hash of content as read; pass back to save() to detect concurrent edits
}

export type SaveResult =
  | { status: 'saved'; hash: string }
  | { status: 'unchanged'; hash: string }
  /** The note changed since it was read. The new text was written to conflictPath; the original is untouched. */
  | { status: 'conflict'; conflictPath: string; currentHash: string };

export class NotAMarkdownNoteError extends Error {
  constructor(path: string) {
    super(`Not a Markdown note: ${path}`);
    this.name = 'NotAMarkdownNoteError';
  }
}

export const CANVAS_DIR = `${ATLAS_DIR}/canvas`;
export const CANVAS_EXT = '.canvas';

export class NotACanvasError extends Error {
  constructor(path: string) {
    super(`Not a canvas file: ${path}`);
    this.name = 'NotACanvasError';
  }
}

/** Canvas layout files live only in .atlas/canvas/ and end in .canvas (JSON Canvas–style). */
export function assertCanvasPath(path: string): string {
  const p = normalizePath(path);
  if (!p.startsWith(`${CANVAS_DIR}/`) || extname(p).toLowerCase() !== CANVAS_EXT) throw new NotACanvasError(p);
  return p;
}

function assertNotePath(path: string): string {
  const p = normalizePath(path);
  if (extname(p).toLowerCase() !== '.md') throw new NotAMarkdownNoteError(p);
  if (isReserved(p)) throw new Error(`Path is inside a reserved ATLAS folder: ${p}`);
  return p;
}

/** Serializes writes to the same path across tabs/windows using the Web Locks API when present. */
async function withLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) return fn();
  return locks.request(`atlas:file:${path}`, fn) as Promise<T>;
}

function timestamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * The Vault enforces ATLAS data-integrity rules on top of a raw StorageAdapter:
 *  - Markdown files are the source of truth for note content.
 *  - create() never overwrites an existing file.
 *  - save() never silently overwrites a note that changed since it was read; it writes a conflict copy.
 *  - delete() moves notes to .trash/ instead of destroying them.
 */
export class Vault {
  constructor(
    readonly storage: StorageAdapter,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async listNotes(): Promise<string[]> {
    const entries = await this.storage.list();
    return entries
      .filter((e) => e.kind === 'file' && extname(e.path).toLowerCase() === '.md' && !isReserved(e.path))
      .map((e) => e.path);
  }

  async read(path: string): Promise<NoteSnapshot> {
    return this.readFile(assertNotePath(path));
  }

  private async readFile(p: string): Promise<NoteSnapshot> {
    const content = await this.storage.readText(p);
    return { path: p, content, hash: await sha256(content) };
  }

  async create(path: string, content = ''): Promise<NoteSnapshot> {
    return this.createFile(assertNotePath(path), content);
  }

  private async createFile(p: string, content: string): Promise<NoteSnapshot> {
    if (await this.storage.exists(p)) throw new FileExistsError(p);
    await this.storage.writeText(p, content);
    return { path: p, content, hash: await sha256(content) };
  }

  /** Saves content, provided the note still matches baseHash (the hash from read/create/last save). */
  async save(path: string, content: string, baseHash: string): Promise<SaveResult> {
    const p = assertNotePath(path);
    return withLock(p, () => this.saveLocked(p, content, baseHash));
  }

  private async saveLocked(p: string, content: string, baseHash: string): Promise<SaveResult> {
    const newHash = await sha256(content);
    const current = await this.storage.readText(p);
    const currentHash = await sha256(current);
    if (currentHash === newHash) return { status: 'unchanged', hash: newHash };
    if (currentHash !== baseHash) {
      const conflictPath = await this.freePath(p, `conflict ${timestamp(this.now())}`);
      await this.storage.writeText(conflictPath, content);
      return { status: 'conflict', conflictPath, currentHash };
    }
    await this.storage.writeText(p, content);
    const verify = await this.storage.readText(p);
    if (verify !== content) throw new Error(`Write verification failed for ${p}`);
    return { status: 'saved', hash: newHash };
  }

  /** Moves a note to .trash/<timestamp>/<original path>. Returns the trash path. */
  async trash(path: string): Promise<string> {
    return this.trashFile(assertNotePath(path));
  }

  private async trashFile(p: string): Promise<string> {
    const stamp = timestamp(this.now()).replace(' ', '_');
    let dest = joinPath(TRASH_DIR, stamp, p);
    if (await this.storage.exists(dest)) dest = await this.freePath(dest, 'dup');
    await this.storage.move(p, dest);
    return dest;
  }

  /** Renames a note without overwriting an existing one. */
  async rename(from: string, to: string): Promise<void> {
    const src = assertNotePath(from);
    const dst = assertNotePath(to);
    if (await this.storage.exists(dst)) throw new FileExistsError(dst);
    await this.storage.move(src, dst);
  }

  // ── Canvas layout files: same integrity rules as notes ─────────────────────

  async listCanvases(): Promise<string[]> {
    const entries = await this.storage.list(CANVAS_DIR);
    return entries.filter((e) => e.kind === 'file' && extname(e.path).toLowerCase() === CANVAS_EXT).map((e) => e.path);
  }

  async readCanvas(path: string): Promise<NoteSnapshot> {
    return this.readFile(assertCanvasPath(path));
  }

  async createCanvas(path: string, content: string): Promise<NoteSnapshot> {
    return this.createFile(assertCanvasPath(path), content);
  }

  async saveCanvas(path: string, content: string, baseHash: string): Promise<SaveResult> {
    const p = assertCanvasPath(path);
    return withLock(p, () => this.saveLocked(p, content, baseHash));
  }

  async trashCanvas(path: string): Promise<string> {
    return this.trashFile(assertCanvasPath(path));
  }

  /** Finds "name (label).md", "name (label 2).md", … that does not exist yet. */
  private async freePath(path: string, label: string): Promise<string> {
    const { dir, name } = splitPath(path);
    const ext = extname(path);
    const base = ext ? name.slice(0, -ext.length) : name;
    for (let i = 1; i < 1000; i++) {
      const suffix = i === 1 ? label : `${label} ${i}`;
      const candidate = joinPath(...dir, `${base} (${suffix})${ext}`);
      if (!(await this.storage.exists(candidate))) return candidate;
    }
    throw new Error(`Could not find a free path for ${path}`);
  }
}
