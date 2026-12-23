import { normalizePath } from './paths';
import { FileExistsError, FileNotFoundError, type FileEntry, type FileStat, type StorageAdapter } from './types';

/** In-memory adapter for tests and as a fallback when no persistent storage exists. */
export class MemoryStorage implements StorageAdapter {
  readonly id = 'memory';
  private files = new Map<string, { content: string | Uint8Array; modified: number }>();
  /** Directories made explicitly (empty folders); others exist implicitly while files lie beneath them. */
  private dirs = new Set<string>();

  async readText(path: string): Promise<string> {
    const f = this.files.get(normalizePath(path));
    if (!f) throw new FileNotFoundError(path);
    return typeof f.content === 'string' ? f.content : new TextDecoder().decode(f.content);
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const f = this.files.get(normalizePath(path));
    if (!f) throw new FileNotFoundError(path);
    return typeof f.content === 'string' ? new TextEncoder().encode(f.content) : f.content.slice();
  }

  async writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    this.files.set(normalizePath(path), { content: bytes.slice(), modified: Date.now() });
  }

  async writeText(path: string, content: string): Promise<void> {
    this.files.set(normalizePath(path), { content, modified: Date.now() });
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(normalizePath(path));
  }

  async stat(path: string): Promise<FileStat> {
    const f = this.files.get(normalizePath(path));
    if (!f) throw new FileNotFoundError(path);
    return { size: typeof f.content === 'string' ? new TextEncoder().encode(f.content).length : f.content.length, modified: f.modified };
  }

  async list(dir = ''): Promise<FileEntry[]> {
    const prefix = dir === '' ? '' : normalizePath(dir) + '/';
    const dirs = new Set<string>();
    const out: FileEntry[] = [];
    const addDir = (d: string) => {
      if (!dirs.has(d)) {
        dirs.add(d);
        out.push({ path: d, kind: 'directory' });
      }
    };
    for (const d of [...this.dirs].sort()) {
      if (!d.startsWith(prefix)) continue;
      const parts = d.split('/');
      for (let i = prefix.split('/').length; i <= parts.length; i++) addDir(parts.slice(0, i).join('/'));
    }
    for (const path of [...this.files.keys()].sort()) {
      if (!path.startsWith(prefix)) continue;
      const parts = path.split('/');
      for (let i = prefix.split('/').length; i < parts.length; i++) {
        addDir(parts.slice(0, i).join('/'));
      }
      out.push({ path, kind: 'file' });
    }
    return out;
  }

  async removeFile(path: string): Promise<void> {
    if (!this.files.delete(normalizePath(path))) throw new FileNotFoundError(path);
  }

  async move(from: string, to: string): Promise<void> {
    const src = normalizePath(from);
    const dst = normalizePath(to);
    const f = this.files.get(src);
    if (!f) throw new FileNotFoundError(from);
    if (this.files.has(dst)) throw new FileExistsError(to);
    this.files.set(dst, f);
    this.files.delete(src);
  }

  /** Directories are implicit here: removing one succeeds whenever no file lies beneath it. */
  async removeEmptyDir(path: string): Promise<void> {
    const dir = normalizePath(path);
    const prefix = dir + '/';
    for (const p of this.files.keys()) if (p.startsWith(prefix)) throw new Error(`Directory not empty: ${path}`);
    for (const d of this.dirs) if (d.startsWith(prefix)) throw new Error(`Directory not empty: ${path}`);
    this.dirs.delete(dir);
  }

  async makeDir(path: string): Promise<void> {
    this.dirs.add(normalizePath(path));
  }
}
