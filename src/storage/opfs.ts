import { normalizePath, splitPath } from './paths';
import { FileExistsError, FileNotFoundError, type FileEntry, type FileStat, type StorageAdapter } from './types';

/**
 * Origin Private File System adapter. Notes are stored as real .md files.
 *
 * Two ways to write, chosen once by probeOpfs():
 * - 'stream': FileSystemWritableFileStream (Safari 26+, Chromium). It writes to a swap file and replaces the target
 *   only when close() succeeds, so a crash mid-write leaves the previous content intact.
 * - 'worker': older Safari has OPFS but no createWritable on the main thread. Writes then go through a dedicated
 *   worker with a sync access handle (opfsWorker.ts), which overwrites in place and cuts the tail last, so the file is
 *   never empty mid-write. Reads, listing and deletes work the same in both modes.
 */
export type WriteMode = 'stream' | 'worker';
let writeMode: WriteMode | null = null;

const hasCreateWritable = () => typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;

export function opfsSupport(): { available: boolean; reason?: string } {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    return { available: false, reason: 'navigator.storage.getDirectory is unavailable' };
  }
  if (!hasCreateWritable() && typeof Worker === 'undefined') {
    return { available: false, reason: 'FileSystemFileHandle.createWritable is unavailable' };
  }
  return { available: true };
}

/**
 * Feature detection is not enough: Safari Private Browsing (and WebKit ephemeral sessions)
 * expose the API but getDirectory() rejects. This actually opens the OPFS root, and without createWritable it
 * proves the worker can write by writing, reading back and removing a scratch file.
 */
export async function probeOpfs(): Promise<{ available: boolean; reason?: string; mode?: WriteMode }> {
  const support = opfsSupport();
  if (!support.available) return support;
  let origin: FileSystemDirectoryHandle;
  try {
    origin = await navigator.storage.getDirectory();
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return { available: false, reason: `storage is blocked (private browsing?) — ${msg}` };
  }
  if (hasCreateWritable()) {
    writeMode = 'stream';
    return { available: true, mode: 'stream' };
  }
  try {
    const probeDir = 'atlas-write-probe';
    const text = `probe ${Date.now()}`;
    await workerWrite(probeDir, 'probe.txt', text);
    const dir = await origin.getDirectoryHandle(probeDir);
    const back = await (await (await dir.getFileHandle('probe.txt')).getFile()).text();
    await origin.removeEntry(probeDir, { recursive: true }).catch(() => undefined);
    if (back !== text) throw new Error('read-back did not match');
    writeMode = 'worker';
    return { available: true, mode: 'worker' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { available: false, reason: `FileSystemFileHandle.createWritable is unavailable, and the worker fallback failed (${msg})` };
  }
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./opfsWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; error?: string }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve();
    else p.reject(new Error(e.data.error ?? 'write failed'));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(`storage worker failed: ${e.message}`));
    pending.clear();
    worker = null;
  };
  return worker;
}

function workerWrite(vault: string, path: string, data: string | Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    getWorker().postMessage(typeof data === 'string' ? { id, vault, path, text: data } : { id, vault, path, bytes: data });
  });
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
    const support = writeMode ? { available: true } : await probeOpfs();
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

  async readBytes(path: string): Promise<Uint8Array> {
    const file = await (await this.fileHandle(path, false)).getFile();
    return new Uint8Array(await file.arrayBuffer());
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return this.writeData(path, bytes);
  }

  async writeText(path: string, content: string): Promise<void> {
    return this.writeData(path, content);
  }

  private async writeData(path: string, content: string | Uint8Array): Promise<void> {
    if (writeMode === 'worker') {
      await this.fileHandle(path, true); // same path checks and parent folders as the stream mode
      return workerWrite(this.vaultName, normalizePath(path), content);
    }
    const handle = await this.fileHandle(path, true);
    const writable = await handle.createWritable({ keepExistingData: false });
    try {
      await writable.write(typeof content === 'string' ? content : (content as Uint8Array<ArrayBuffer>));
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
    // Bytes, not text: the same move carries notes and images.
    const content = await this.readBytes(from);
    try {
      await this.writeBytes(to, content);
      const check = await this.readBytes(to);
      if (check.length !== content.length || check.some((b, i) => b !== content[i])) throw new Error(`Move verification failed: ${from} -> ${to}`);
    } catch (e) {
      // The target did not exist before this call: never leave a partial or empty copy behind.
      await this.removeFile(to).catch(() => undefined);
      throw e;
    }
    await this.removeFile(from);
  }

  async makeDir(path: string): Promise<void> {
    await this.dirHandle(normalizePath(path).split('/'), true);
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
