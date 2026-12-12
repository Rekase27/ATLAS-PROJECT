import { sha256 } from '../storage/hash';
import { TRASH_DIR, extname, isReserved, joinPath, normalizePath, splitPath } from '../storage/paths';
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
    const p = assertNotePath(path);
    const content = await this.storage.readText(p);
    return { path: p, content, hash: await sha256(content) };
  }

  async create(path: string, content = ''): Promise<NoteSnapshot> {
    const p = assertNotePath(path);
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
    const p = assertNotePath(path);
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
