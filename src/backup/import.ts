import { parseCanvas } from '../canvas/model';
import { sha256, sha256Bytes } from '../storage/hash';
import { MAX_IMAGE_BYTES, isImagePath } from '../notes/attachments';
import { isReserved, normalizePath } from '../storage/paths';
import { FileExistsError } from '../storage/types';
import { CANVAS_DIR, type Vault } from '../vault/vault';
import { MANIFEST_PATH } from './export';
import { LIMITS, readZip } from './zip';

export { ImportLimitError, LIMITS } from './zip';

export type ImportEntryStatus = 'new' | 'identical' | 'differs';
export interface ImportEntry {
  path: string;
  kind: 'note' | 'canvas' | 'image';
  status: ImportEntryStatus;
  content: string | Uint8Array;
  copyPath?: string;
}
export type ImportSkipReason = 'unsafe path' | 'not a note or canvas' | 'not text' | 'damaged canvas' | 'image too large';
export interface ImportSkip {
  name: string;
  reason: ImportSkipReason;
}
export interface ImportPlan {
  entries: ImportEntry[];
  skipped: ImportSkip[];
  exportedAt: string | null;
  /** Label for imported copies, e.g. "imported 2026-12-13". */
  copyLabel: string;
}
export interface ImportResult {
  written: string[];
  copies: string[];
  failed: { path: string; error: string } | null;
}

const RESERVED_TOP = new Set(['.atlas', '.trash']);

function dateLabel(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `imported ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Mac/Windows litter that is skipped without being listed. */
function isSilentlyIgnored(name: string): boolean {
  if (name.startsWith('__MACOSX/')) return true;
  const base = name.split('/').pop() ?? '';
  return base.startsWith('.') || base === 'Thumbs.db' || base === 'desktop.ini';
}

function kindOf(path: string): 'note' | 'canvas' | 'image' | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') && !isReserved(path)) return 'note';
  if (isImagePath(path)) return 'image';
  const rest = path.startsWith(`${CANVAS_DIR}/`) ? path.slice(CANVAS_DIR.length + 1) : null;
  if (rest && !rest.includes('/') && lower.endsWith('.canvas')) return 'canvas';
  return null;
}

/** Reads the zip and compares it with the vault. Writes nothing. */
export async function planImport(vault: Vault, bytes: Uint8Array, now: Date, limits = LIMITS): Promise<ImportPlan> {
  const copyLabel = dateLabel(now);
  const raw = readZip(bytes, limits).filter((e) => !isSilentlyIgnored(e.name));

  // One shared top-level folder (e.g. a zipped vault folder) is dropped; never .atlas/.trash.
  const firsts = new Set(raw.map((e) => (e.name.includes('/') ? e.name.split('/')[0] : '')));
  const [only] = [...firsts];
  const strip = raw.length > 0 && firsts.size === 1 && only && !RESERVED_TOP.has(only) ? `${only}/` : '';

  const existing = new Map<string, string>(); // lower-cased path → actual path
  for (const e of await vault.storage.list()) if (e.kind === 'file') existing.set(e.path.toLowerCase(), e.path);
  const taken = new Set(existing.keys());

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const plan: ImportPlan = { entries: [], skipped: [], exportedAt: null, copyLabel };
  for (const { name, data } of raw.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = strip ? name.slice(strip.length) : name;
    if (rel === MANIFEST_PATH) {
      try {
        const m = JSON.parse(new TextDecoder().decode(data)) as { format?: unknown; exportedAt?: unknown };
        if (m.format === 'atlas-export' && typeof m.exportedAt === 'string') plan.exportedAt = m.exportedAt;
      } catch {
        /* informational only */
      }
      continue;
    }
    let path: string;
    try {
      if (rel.includes('\\') || rel.startsWith('/')) throw new Error('unsafe');
      path = normalizePath(rel);
    } catch {
      plan.skipped.push({ name, reason: 'unsafe path' });
      continue;
    }
    const kind = kindOf(path);
    if (!kind) {
      plan.skipped.push({ name, reason: 'not a note or canvas' });
      continue;
    }
    let content: string | Uint8Array;
    if (kind === 'image') {
      if (data.length > MAX_IMAGE_BYTES) {
        plan.skipped.push({ name, reason: 'image too large' });
        continue;
      }
      content = data;
    } else {
      try {
        content = decoder.decode(data);
      } catch {
        plan.skipped.push({ name, reason: 'not text' });
        continue;
      }
    }
    if (kind === 'canvas' && typeof content === 'string' && parseCanvas(content).errors.length > 0) {
      plan.skipped.push({ name, reason: 'damaged canvas' });
      continue;
    }
    const lower = path.toLowerCase();
    const current = existing.get(lower);
    if (current !== undefined) {
      const mine = await vault.storage.readBytes(current);
      const same = (await sha256Bytes(mine)) === (typeof content === 'string' ? await sha256(content) : await sha256Bytes(content));
      if (same) {
        plan.entries.push({ path, kind, status: 'identical', content });
        continue;
      }
    }
    if (current !== undefined || taken.has(lower)) {
      const copyPath = await vault.availablePath(path, copyLabel, taken);
      taken.add(copyPath.toLowerCase());
      plan.entries.push({ path, kind, status: 'differs', content, copyPath });
    } else {
      taken.add(lower);
      plan.entries.push({ path, kind, status: 'new', content });
    }
  }
  return plan;
}

/** Writes new files and copies. Never overwrites: a file that appeared since planning gets a copy instead. */
export async function applyImport(vault: Vault, plan: ImportPlan, onProgress?: (done: number, total: number) => void): Promise<ImportResult> {
  const todo = plan.entries.filter((e) => e.status !== 'identical');
  const result: ImportResult = { written: [], copies: [], failed: null };
  const taken = new Set<string>();
  for (const e of await vault.storage.list()) if (e.kind === 'file') taken.add(e.path.toLowerCase());
  for (const [i, entry] of todo.entries()) {
    let target = entry.status === 'differs' ? entry.copyPath! : entry.path;
    try {
      if (taken.has(target.toLowerCase())) target = await vault.availablePath(entry.path, plan.copyLabel, taken);
      try {
        await write(vault, entry.kind, target, entry.content);
      } catch (err) {
        if (!(err instanceof FileExistsError)) throw err;
        target = await vault.availablePath(entry.path, plan.copyLabel, taken);
        await write(vault, entry.kind, target, entry.content);
      }
    } catch (err) {
      result.failed = { path: target, error: err instanceof Error ? err.message : String(err) };
      break;
    }
    taken.add(target.toLowerCase());
    result.written.push(target);
    if (target !== entry.path) result.copies.push(target);
    onProgress?.(i + 1, todo.length);
  }
  return result;
}

function write(vault: Vault, kind: 'note' | 'canvas' | 'image', path: string, content: string | Uint8Array) {
  if (kind === 'image' || content instanceof Uint8Array) return vault.createImage(path, typeof content === 'string' ? new TextEncoder().encode(content) : content);
  return kind === 'canvas' ? vault.createCanvas(path, content) : vault.create(path, content);
}
