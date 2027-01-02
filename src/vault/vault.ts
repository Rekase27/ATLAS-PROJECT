import { sha256, sha256Bytes } from '../storage/hash';
import { ATLAS_DIR, TRASH_DIR, extname, isReserved, joinPath, normalizePath, splitPath } from '../storage/paths';
import { FileExistsError, FileNotFoundError, type StorageAdapter } from '../storage/types';
import { listVersions, rememberVersion } from './history';
import { listRecovery, type RecoveryEntry } from '../storage/recovery';
import { parseTrashPath, type TrashItem } from './trash';
import { ATTACHMENTS_DIR, MAX_IMAGE_BYTES, imageFileName, isImagePath } from '../notes/attachments';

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
export const INDEX_CACHE_PATH = `${ATLAS_DIR}/index-cache.json`;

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

function assertFolderPath(path: string): string {
  const p = normalizePath(path);
  if (isReserved(p)) throw new Error(`Path is inside a reserved ATLAS folder: ${p}`);
  return p;
}

function assertNotePath(path: string): string {
  const p = normalizePath(path);
  if (extname(p).toLowerCase() !== '.md') throw new NotAMarkdownNoteError(p);
  if (isReserved(p)) throw new Error(`Path is inside a reserved ATLAS folder: ${p}`);
  return p;
}

/** Tail of the queue per lock name, for runtimes without Web Locks (older Safari, tests). */
const localQueues = new Map<string, Promise<unknown>>();

/**
 * Serializes writes to the same path: across tabs/windows with the Web Locks API when present, otherwise at least
 * within this tab (a promise queue per name). Without the fallback, two restores of the same name raced.
 */
async function withLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (locks) return locks.request(`atlas:file:${path}`, fn) as Promise<T>;
  const prev = localQueues.get(path) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  localQueues.set(path, tail);
  void tail.then(() => {
    if (localQueues.get(path) === tail) localQueues.delete(path);
  });
  return run;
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
    return withLock('vault-mutation', () => this.createFileLocked(p, content));
  }

  private async createFileLocked(p: string, content: string): Promise<NoteSnapshot> {
    if (await this.storage.exists(p)) throw new FileExistsError(p);
    try {
      await this.storage.writeText(p, content);
    } catch (e) {
      // OPFS creates the file before writing; a failed write (e.g. storage full) must not leave it empty.
      await this.storage.removeFile(p).catch(() => undefined);
      throw e;
    }
    return { path: p, content, hash: await sha256(content) };
  }

  /** Saves content, provided the note still matches baseHash (the hash from read/create/last save). */
  async save(path: string, content: string, baseHash: string): Promise<SaveResult> {
    const p = assertNotePath(path);
    return withLock('vault-mutation', () => this.saveLocked(p, content, baseHash));
  }

  private async saveLocked(p: string, content: string, baseHash: string): Promise<SaveResult> {
    const newHash = await sha256(content);
    let current: string;
    try { current = await this.storage.readText(p); }
    catch (e) {
      if (!(e instanceof FileNotFoundError)) throw e;
      // A concurrent move/delete must not discard the editor's newer text.
      const conflictPath = await this.availablePath(p, `conflict ${timestamp(this.now())}`);
      await this.createFileLocked(conflictPath, content);
      return { status: 'conflict', conflictPath, currentHash: '' };
    }
    const currentHash = await sha256(current);
    if (currentHash === newHash) return { status: 'unchanged', hash: newHash };
    if (currentHash !== baseHash) {
      const conflictPath = await this.availablePath(p, `conflict ${timestamp(this.now())}`);
      await this.createFileLocked(conflictPath, content);
      return { status: 'conflict', conflictPath, currentHash };
    }
    if (extname(p).toLowerCase() === '.md') {
      await rememberVersion(this.storage, p, current, currentHash, Date.now()).catch(() => undefined);
    }
    await this.storage.writeText(p, content);
    const verify = await this.storage.readText(p);
    if (verify !== content) throw new Error(`Write verification failed for ${p}`);
    return { status: 'saved', hash: newHash };
  }

  async noteHistory(path: string) {
    return listVersions(this.storage, assertNotePath(path));
  }

  async restoreVersionAsCopy(path: string, id: string): Promise<string> {
    return withLock('vault-mutation', async () => {
      const p = assertNotePath(path);
      const version = (await listVersions(this.storage,p)).find(v => v.id===id);
      if (!version) throw new Error('This version is no longer available.');
      const dest = await this.availablePath(p,'restored version');
      await this.createFileLocked(dest,version.content);
      return dest;
    });
  }

  async recoveryEntries() { return listRecovery(this.storage); }

  async recoverAsCopy(entry: RecoveryEntry): Promise<string> {
    return withLock('vault-mutation', async () => {
      const current = (await listRecovery(this.storage)).find(e=>e.id===entry.id && e.hash===entry.hash);
      if (!current) throw new Error('This recovery copy is no longer available.');
      const bytes=await this.storage.readBytes(current.id+'/previous.bin');
      if(await sha256Bytes(bytes)!==current.hash) throw new Error('Recovery copy changed.');
      const dest=await this.availablePath(current.path,'recovered');
      if(isImagePath(dest)) await this.writeImageFile(dest,bytes);
      else {
        if(dest.startsWith(CANVAS_DIR+'/')) assertCanvasPath(dest); else assertNotePath(dest);
        // Preserve bytes exactly, including any Markdown encoding.
        try { await this.storage.writeBytes(dest,bytes); }
        catch(e) { await this.storage.removeFile(dest).catch(()=>undefined); throw e; }
      }
      return dest;
    });
  }

  /** Moves a note to .trash/<timestamp>/<original path>. Returns the trash path. */
  async trash(path: string): Promise<string> {
    return this.trashFile(assertNotePath(path));
  }

  private async trashFile(p: string): Promise<string> {
    return withLock('vault-mutation', () => this.trashFileLocked(p));
  }

  async trashIfUnchanged(path: string, matches: () => Promise<boolean>): Promise<boolean> {
    const p = normalizePath(path);
    if (!isImagePath(p)) {
      if (p.startsWith(CANVAS_DIR + '/')) assertCanvasPath(p);
      else assertNotePath(p);
    }
    return withLock('vault-mutation', async () => {
      if (!(await this.storage.exists(p)) || !(await matches())) return false;
      await this.trashFileLocked(p);
      return true;
    });
  }

  private async trashFileLocked(p: string): Promise<string> {
    const stamp = timestamp(this.now()).replace(' ', '_');
    let dest = joinPath(TRASH_DIR, stamp, p);
    if (await this.storage.exists(dest)) dest = await this.availablePath(dest, 'dup');
    await this.storage.move(p, dest);
    return dest;
  }

  /**
   * Writes a copy of a note's text straight into the Trash as "<name> (<label>).md", keeping its folder, so it can
   * be restored from the Trash browser beside the note. Never touches the note itself. Returns the trash path.
   */
  async trashCopy(path: string, content: string, label: string): Promise<string> {
    const p = assertNotePath(path);
    return withLock('vault-mutation', async () => {
      const { dir, name } = splitPath(p);
      const ext = extname(p);
      const base = ext ? name.slice(0, -ext.length) : name;
      const stamp = timestamp(this.now()).replace(' ', '_');
      let dest = joinPath(TRASH_DIR, stamp, ...dir, `${base} (${label})${ext}`);
      if (await this.storage.exists(dest)) dest = await this.availablePath(dest, 'dup');
      await this.createFileLocked(dest, content);
      return dest;
    });
  }

  /** Renames a note without overwriting an existing one. */
  async rename(from: string, to: string): Promise<void> {
    return withLock('vault-mutation', async () => {
      const src = assertNotePath(from);
      const dst = assertNotePath(to);
      if (await this.storage.exists(dst)) throw new FileExistsError(dst);
      await this.storage.move(src, dst);
    });
  }

  // ── Canvas layout files: same integrity rules as notes ─────────────────────

  /** The disposable search-index cache (never exported, never a source of truth). */
  async readIndexCache(): Promise<string | null> {
    try {
      return await this.storage.readText(INDEX_CACHE_PATH);
    } catch {
      return null;
    }
  }

  async writeIndexCache(text: string): Promise<void> {
    await this.storage.writeText(INDEX_CACHE_PATH, text);
  }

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
    return withLock('vault-mutation', () => this.saveLocked(p, content, baseHash));
  }

  async trashCanvas(path: string): Promise<string> {
    return this.trashFile(assertCanvasPath(path));
  }

  // ── Trash browser: restore and permanent deletion (only inside .trash/) ──

  async listTrash(): Promise<TrashItem[]> {
    const items: TrashItem[] = [];
    for (const e of await this.storage.list(TRASH_DIR)) {
      if (e.kind !== 'file') continue;
      const t = parseTrashPath(e.path);
      if (!t) continue;
      const kind = t.original.startsWith(`${CANVAS_DIR}/`) ? 'canvas' : isImagePath(t.original) ? 'image' : 'note';
      const size = (await this.storage.stat(e.path)).size;
      items.push({ trashPath: e.path, original: t.original, trashedAt: t.trashedAt, kind, size });
    }
    return items.sort((a, b) => b.trashedAt.getTime() - a.trashedAt.getTime() || a.original.localeCompare(b.original));
  }

  /** Moves a trashed file back to its original path, or beside it as "(restored)" if that is taken. */
  async restoreFromTrash(trashPath: string): Promise<string> {
    // One restore at a time: two restores choosing the same free name must not overwrite each other.
    return withLock('vault-mutation', () => this.restoreLocked(trashPath));
  }

  private async restoreLocked(trashPath: string): Promise<string> {
    const t = this.assertTrash(trashPath);
    const taken = new Set((await this.storage.list()).filter((e) => e.kind === 'file').map((e) => e.path.toLowerCase()));
    const dest = taken.has(t.original.toLowerCase()) ? await this.availablePath(t.original, 'restored', taken) : t.original;
    await this.storage.move(normalizePath(trashPath), dest);
    await this.pruneTrashDirs();
    return dest;
  }

  async deleteFromTrash(trashPath: string): Promise<void> {
    return withLock('vault-mutation', async () => {
      this.assertTrash(trashPath);
      await this.storage.removeFile(normalizePath(trashPath));
      await this.pruneTrashDirs();
    });
  }

  /** Permanently deletes every file in the trash. Returns how many were deleted. */
  async emptyTrash(): Promise<number> {
    return withLock('vault-mutation', async () => {
      let n = 0;
      for (const e of await this.storage.list(TRASH_DIR)) {
        if (e.kind !== 'file') continue;
        await this.storage.removeFile(e.path);
        n++;
      }
      await this.pruneTrashDirs();
      return n;
    });
  }

  private assertTrash(p: string) {
    const t = parseTrashPath(p);
    if (!t) throw new Error(`Not an item in the Trash: ${p}`);
    return t;
  }

  /** Removes now-empty folders under .trash, deepest first. Never removes anything with content. */
  private async pruneTrashDirs(): Promise<void> {
    const dirs = (await this.storage.list(TRASH_DIR)).filter((e) => e.kind === 'directory').map((e) => e.path);
    dirs.sort((a, b) => b.split('/').length - a.split('/').length);
    for (const d of dirs) {
      try {
        await this.storage.removeEmptyDir(d);
      } catch {
        /* not empty or already gone */
      }
    }
  }

  // ── Images (attachments) ─────────────────────────────────────────

  /** Every image in the vault (outside .atlas and .trash). */
  async listImages(): Promise<string[]> {
    return (await this.storage.list()).filter((e) => e.kind === 'file' && isImagePath(e.path)).map((e) => e.path);
  }

  async readImage(path: string): Promise<Uint8Array> {
    if (!isImagePath(path)) throw new Error(`Not an image: ${path}`);
    return this.storage.readBytes(normalizePath(path));
  }

  /** Stores a new image in Attachments/ under a free name (never overwrites). Returns its path. */
  async addImage(originalName: string, type: string, bytes: Uint8Array): Promise<string> {
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`Images can be up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB; this one is ${(bytes.length / 1024 / 1024).toFixed(1)} MB.`);
    const name = imageFileName(originalName, type, this.now());
    return withLock('vault-mutation', async () => {
      let path = joinPath(ATTACHMENTS_DIR, name);
      if (await this.storage.exists(path)) path = await this.availablePath(path, 'copy');
      await this.writeImageFile(path, bytes);
      return path;
    });
  }

  /** Writes an image at a path that does not exist yet (sync and import). */
  async createImage(path: string, bytes: Uint8Array): Promise<void> {
    return withLock('vault-mutation', async () => {
      const p = normalizePath(path);
      if (!isImagePath(p)) throw new Error(`Not an image: ${path}`);
      if (await this.storage.exists(p)) throw new FileExistsError(p);
      await this.writeImageFile(p, bytes);
    });
  }

  /** Replaces an image's bytes (sync: the copy on GitHub changed and this one did not). */
  async replaceImage(path: string, bytes: Uint8Array): Promise<void> {
    return withLock('vault-mutation', async () => {
      const p = normalizePath(path);
      if (!isImagePath(p)) throw new Error(`Not an image: ${path}`);
      await this.writeImageFile(p, bytes);
    });
  }

  private async writeImageFile(p: string, bytes: Uint8Array): Promise<void> {
    const existed = await this.storage.exists(p);
    try {
      await this.storage.writeBytes(p, bytes);
    } catch (e) {
      if (!existed) await this.storage.removeFile(p).catch(() => undefined);
      throw e;
    }
  }

  /** Moves an image to the Trash. */
  async trashImage(path: string): Promise<string> {
    const p = normalizePath(path);
    if (!isImagePath(p)) throw new Error(`Not an image: ${path}`);
    return this.trashFile(p);
  }

  // ── Folders ──────────────────────────────────────────────────────

  /** Creates an (empty) folder. Refuses reserved folders and folders that already exist. */
  async createFolder(path: string): Promise<string> {
    return withLock('vault-mutation', async () => {
      const p = assertFolderPath(path);
      if (await this.folderExists(p)) throw new FileExistsError(p);
      if (await this.storage.exists(p)) throw new FileExistsError(p);
      await this.storage.makeDir(p);
      return p;
    });
  }

  /** Whether a folder exists (made empty, or with files beneath it). */
  async folderExists(path: string): Promise<boolean> {
    const p = normalizePath(path);
    const i = p.lastIndexOf('/');
    const parent = i < 0 ? '' : p.slice(0, i);
    try {
      return (await this.storage.list(parent)).some((e) => e.kind === 'directory' && e.path === p);
    } catch {
      return false;
    }
  }

  /** Every file inside a folder (notes and anything else), deepest folders included. */
  async folderFiles(path: string): Promise<string[]> {
    const p = assertFolderPath(path);
    return (await this.storage.list(p)).filter((e) => e.kind === 'file').map((e) => e.path);
  }

  /**
   * Moves or renames a folder with everything in it. Refuses to overwrite anything: if any destination file exists,
   * nothing is moved. Returns the moves made (old path → new path), so links can follow.
   */
  async moveFolder(from: string, to: string): Promise<{ from: string; to: string }[]> {
    return withLock('vault-mutation', async () => {
      const src = assertFolderPath(from);
      const dst = assertFolderPath(to);
      if (dst === src) return [];
      if (dst.startsWith(`${src}/`)) throw new Error('A folder cannot be moved into itself.');
      if ((await this.folderExists(dst)) || (await this.storage.exists(dst))) throw new FileExistsError(dst);
      if (!(await this.folderExists(src))) throw new Error(`No folder “${src}”.`);
      const files = await this.folderFiles(src);
      const moves = files.map((f) => ({ from: f, to: dst + f.slice(src.length) }));
      for (const m of moves) if (await this.storage.exists(m.to)) throw new FileExistsError(m.to);
      await this.storage.makeDir(dst);
      for (const m of moves) await this.storage.move(m.from, m.to);
      // Keep empty subfolders, then remove the old ones (deepest first).
      const dirs = (await this.storage.list(src)).filter((e) => e.kind === 'directory').map((e) => e.path);
      for (const d of dirs) await this.storage.makeDir(dst + d.slice(src.length));
      await this.removeDirs(src, dirs);
      return moves;
    });
  }

  /** Moves a folder's files to the Trash (one entry per file, restorable one by one) and removes the folder. */
  async trashFolder(path: string): Promise<string[]> {
    return withLock('vault-mutation', async () => {
      const p = assertFolderPath(path);
      const stamp = timestamp(this.now()).replace(' ', '_');
      const trashed: string[] = [];
      for (const f of await this.folderFiles(p)) {
        let dest = joinPath(TRASH_DIR, stamp, f);
        if (await this.storage.exists(dest)) dest = await this.availablePath(dest, 'dup');
        await this.storage.move(f, dest);
        trashed.push(f);
      }
      const dirs = (await this.storage.list(p)).filter((e) => e.kind === 'directory').map((e) => e.path);
      await this.removeDirs(p, dirs);
      return trashed;
    });
  }

  private async removeDirs(root: string, dirs: string[]): Promise<void> {
    dirs.sort((a, b) => b.split('/').length - a.split('/').length);
    for (const d of [...dirs, root]) {
      try {
        await this.storage.removeEmptyDir(d);
      } catch {
        /* not empty (something new arrived) or already gone: leave it */
      }
    }
  }

  /**
   * Finds "name (label).md", "name (label 2).md", … that does not exist yet.
   * `taken` (lower-cased paths) makes the check case-insensitive when given.
   */
  async availablePath(path: string, label: string, taken?: Set<string>): Promise<string> {
    const { dir, name } = splitPath(path);
    const ext = extname(path);
    const base = ext ? name.slice(0, -ext.length) : name;
    for (let i = 1; i < 1000; i++) {
      const suffix = i === 1 ? label : `${label} ${i}`;
      const candidate = joinPath(...dir, `${base} (${suffix})${ext}`);
      if (taken ? !taken.has(candidate.toLowerCase()) && !(await this.storage.exists(candidate)) : !(await this.storage.exists(candidate))) return candidate;
    }
    throw new Error(`Could not find a free path for ${path}`);
  }
}
