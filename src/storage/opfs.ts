import { normalizePath, splitPath } from './paths';
import { FileExistsError, FileNotFoundError, type FileEntry, type FileStat, type StorageAdapter } from './types';

/**
 * Origin Private File System adapter. Notes are stored as real .md files.
 *
 * Atomicity: FileSystemWritableFileStream writes to a swap file and only replaces the
 * target when close() succeeds, so a crash mid-write leaves the previous content intact.
 *
 * Limitation: requires FileSystemFileHandle.createWritable (Safari 26+ / Chromium).
 * Older Safari only offers sync access handles inside workers — not supported yet.
 */
export function opfsSupport(): { available: boolean; reason?: string } {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    return { available: false, reason: 'navigator.storage.getDirectory is unavailable' };
  }
  if (typeof FileSystemFileHandle === 'undefined' || !('createWritable' in FileSystemFileHandle.prototype)) {
    return { available: false, reason: 'FileSystemFileHandle.createWritable is unavailable' };
  }
  return { available: true };
}

/**
 * Feature detection is not enough: Safari Private Browsing (and WebKit ephemeral sessions)
 * expose the API but getDirectory() rejects. This actually opens the OPFS root.
 */
export async function probeOpfs(): Promise<{ available: boolean; reason?: string }> {
  const support = opfsSupport();
  if (!support.available) return support;
  try {
    await navigator.storage.getDirectory();
    return { available: true };
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return { available: false, reason: `storage is blocked (private browsing?) — ${msg}` };
  }
}

function isNotFound(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');
}

export class OpfsStorage implements StorageAdapter {
  readonly id = 'opfs';

  private constructor(
    private readonly root: FileSystemDirectoryHandle,
    readonly vaultName: string,
  ) {}

  /** Opens (creating if needed) a vault directory inside OPFS. */
  static async open(vaultName = 'vault'): Promise<OpfsStorage> {
    const support = opfsSupport();
    if (!support.available) throw new Error(`OPFS not supported: ${support.reason}`);
    const origin = await navigator.storage.getDirectory();
    const name = normalizePath(vaultName);
    if (name.includes('/')) throw new Error('Vault name must be a single folder name');
    const root = await origin.getDirectoryHandle(name, { create: true });
    return new OpfsStorage(root, name);
  }

  private async dirHandle(segments: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
    let dir = this.root;
    for (const seg of segments) dir = await dir.getDirectoryHandle(seg, { create });
    return dir;
  }

  private async fileHandle(path: string, create: boolean): Promise<FileSystemFileHandle> {
    const { dir, name } = splitPath(path);
    try {
      const d = await this.dirHandle(dir, create);
      return await d.getFileHandle(name, { create });
    } catch (e) {
      if (isNotFound(e)) throw new FileNotFoundError(path);
      throw e;
    }
  }

  async readText(path: string): Promise<string> {
    const file = await (await this.fileHandle(path, false)).getFile();
    return file.text();
  }

  async writeText(path: string, content: string): Promise<void> {
    const handle = await this.fileHandle(path, true);
    const writable = await handle.createWritable({ keepExistingData: false });
    try {
      await writable.write(content);
      await writable.close();
    } catch (e) {
      await writable.abort().catch(() => undefined);
      throw e;
    }
  }

  async exists(path: string): Promise<boolean> {
    try {
      await this.fileHandle(path, false);
      return true;
    } catch (e) {
      if (e instanceof FileNotFoundError) return false;
      throw e;
    }
  }

  async stat(path: string): Promise<FileStat> {
    const file = await (await this.fileHandle(path, false)).getFile();
    return { size: file.size, modified: file.lastModified };
  }

  async list(dir = ''): Promise<FileEntry[]> {
    const segments = dir === '' ? [] : normalizePath(dir).split('/');
    let start: FileSystemDirectoryHandle;
    try {
      start = await this.dirHandle(segments, false);
    } catch (e) {
      if (isNotFound(e)) return [];
      throw e;
    }
    const out: FileEntry[] = [];
    const walk = async (handle: FileSystemDirectoryHandle, prefix: string[]) => {
      const children: [string, FileSystemHandle][] = [];
      // entries() is not in every TS DOM lib version; iterate via values() + name.
      for await (const child of (handle as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        children.push([child.name, child]);
      }
      children.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      for (const [name, child] of children) {
        const path = [...prefix, name].join('/');
        if (child.kind === 'directory') {
          out.push({ path, kind: 'directory' });
          await walk(child as FileSystemDirectoryHandle, [...prefix, name]);
        } else {
          out.push({ path, kind: 'file' });
        }
      }
    };
    await walk(start, segments);
    return out;
  }

  async removeFile(path: string): Promise<void> {
    const { dir, name } = splitPath(path);
    try {
      const d = await this.dirHandle(dir, false);
      await d.getFileHandle(name); // ensure it is a file, not a directory
      await d.removeEntry(name);
    } catch (e) {
      if (isNotFound(e)) throw new FileNotFoundError(path);
      throw e;
    }
  }

  /** Copy-verify-delete move: the source is removed only after the copy reads back identical. */
  async move(from: string, to: string): Promise<void> {
    if (await this.exists(to)) throw new FileExistsError(to);
    const content = await this.readText(from);
    try {
      await this.writeText(to, content);
      const check = await this.readText(to);
      if (check !== content) throw new Error(`Move verification failed: ${from} -> ${to}`);
    } catch (e) {
      // The target did not exist before this call: never leave a partial or empty copy behind.
      await this.removeFile(to).catch(() => undefined);
      throw e;
    }
    await this.removeFile(from);
  }

  async removeEmptyDir(path: string): Promise<void> {
    const { dir, name } = splitPath(path);
    try {
      const parent = await this.dirHandle(dir, false);
      const child = await parent.getDirectoryHandle(name);
      for await (const _ of (child as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        throw new Error(`Directory not empty: ${path}`);
      }
      await parent.removeEntry(name);
    } catch (e) {
      if (isNotFound(e)) throw new FileNotFoundError(path);
      throw e;
    }
  }
}
