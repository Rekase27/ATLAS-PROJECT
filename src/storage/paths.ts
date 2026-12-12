/**
 * Vault-relative path handling. All storage access goes through normalizePath so that
 * no caller can escape the vault root (e.g. "../x") or use ambiguous paths.
 */
export class InvalidPathError extends Error {
  constructor(path: string, reason: string) {
    super(`Invalid vault path "${path}": ${reason}`);
    this.name = 'InvalidPathError';
  }
}

// Characters that are invalid in file names on iOS/macOS/Windows file systems or unsafe in sync.
const FORBIDDEN = /[\\:*?"<>|\u0000-\u001f]/;

export function normalizePath(input: string): string {
  if (typeof input !== 'string') throw new InvalidPathError(String(input), 'not a string');
  const trimmed = input.normalize('NFC').trim();
  if (trimmed === '') throw new InvalidPathError(input, 'empty');
  if (trimmed.startsWith('/')) throw new InvalidPathError(input, 'must be relative to the vault');
  const parts = trimmed.split('/');
  for (const part of parts) {
    if (part === '') throw new InvalidPathError(input, 'empty segment');
    if (part === '.' || part === '..') throw new InvalidPathError(input, 'relative segments are not allowed');
    if (FORBIDDEN.test(part)) throw new InvalidPathError(input, 'contains a forbidden character');
    if (part !== part.trim()) throw new InvalidPathError(input, 'segment has leading/trailing whitespace');
    if (part.length > 255) throw new InvalidPathError(input, 'segment too long');
  }
  return parts.join('/');
}

export function splitPath(path: string): { dir: string[]; name: string } {
  const parts = normalizePath(path).split('/');
  const name = parts.pop() as string;
  return { dir: parts, name };
}

export function joinPath(...segments: string[]): string {
  return normalizePath(segments.filter((s) => s !== '').join('/'));
}

export function extname(path: string): string {
  const { name } = splitPath(path);
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i) : '';
}

/** Reserved ATLAS folders: application metadata and trash. Never treated as notes. */
export const ATLAS_DIR = '.atlas';
export const TRASH_DIR = '.trash';

export function isReserved(path: string): boolean {
  const first = normalizePath(path).split('/')[0];
  return first === ATLAS_DIR || first === TRASH_DIR;
}
