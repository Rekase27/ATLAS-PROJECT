/**
 * Low-level file storage for a vault. Adapters implement raw primitives only;
 * safety rules (no overwrite, conflict copies, trash) live in the Vault layer.
 */
export interface FileEntry {
  path: string; // vault-relative, normalized
  kind: 'file' | 'directory';
}

export interface FileStat {
  size: number;
  modified: number; // epoch ms, 0 if unknown
}

export class FileNotFoundError extends Error {
  constructor(path: string) {
    super(`File not found: ${path}`);
    this.name = 'FileNotFoundError';
  }
}

export class FileExistsError extends Error {
  constructor(path: string) {
    super(`File already exists: ${path}`);
    this.name = 'FileExistsError';
  }
}

export interface StorageAdapter {
  readonly id: string;
  readText(path: string): Promise<string>;
  /** Writes (creating parent directories). Overwrites if present — callers must guard. */
  writeText(path: string, content: string): Promise<void>;
  /** The file's bytes (images and other attachments). */
  readBytes(path: string): Promise<Uint8Array>;
  /** Writes bytes (creating parent directories). Overwrites if present — callers must guard. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<FileStat>;
  /** Recursively lists files and directories under dir ('' = root). */
  list(dir?: string): Promise<FileEntry[]>;
  /** Removes a single file. Throws FileNotFoundError if missing. */
  removeFile(path: string): Promise<void>;
  /** Moves a file. Throws FileExistsError if destination exists. */
  move(from: string, to: string): Promise<void>;
  /** Removes a directory only if it has no children. Throws if it is not empty. */
  removeEmptyDir(path: string): Promise<void>;
  /** Creates a directory (and its parents). Does nothing if it exists. */
  makeDir(path: string): Promise<void>;
}
