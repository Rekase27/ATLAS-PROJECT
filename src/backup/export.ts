import { unzipSync } from 'fflate';
import { sha256, sha256Bytes } from '../storage/hash';
import type { Vault } from '../vault/vault';
import { zipFiles } from './zip';

export interface ExportManifest {
  format: 'atlas-export';
  version: 1;
  exportedAt: string;
  app: string;
  files: { path: string; size: number; sha256: string }[];
}

export const MANIFEST_PATH = '.atlas/export.json';

export class ExportVerificationError extends Error {
  constructor(readonly path: string) {
    super(`${path} did not match after zipping`);
    this.name = 'ExportVerificationError';
  }
}

export function exportFileName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ATLAS-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`;
}

/** Builds the export zip of every note, canvas and image (never the trash) and verifies it before returning. */
export async function buildExport(
  vault: Vault,
  now: Date,
  app: string,
  /** Extra files to include, e.g. editor text that could not be saved. */
  extra: Record<string, string> = {},
): Promise<{ bytes: Uint8Array; fileName: string; manifest: ExportManifest }> {
  const files: Record<string, string | Uint8Array> = {};
  const manifest: ExportManifest = { format: 'atlas-export', version: 1, exportedAt: now.toISOString(), app, files: [] };
  // Note or canvas is decided by which list a path came from, never by its extension's case.
  const canvases = new Set(await vault.listCanvases());
  const paths = [...(await vault.listNotes()), ...canvases].sort();
  for (const path of paths) {
    const snap = canvases.has(path) ? await vault.readCanvas(path) : await vault.read(path);
    files[path] = snap.content;
    manifest.files.push({ path, size: new TextEncoder().encode(snap.content).length, sha256: snap.hash });
  }
  for (const path of (await vault.listImages()).sort()) {
    const bytes = await vault.readImage(path);
    files[path] = bytes;
    manifest.files.push({ path, size: bytes.length, sha256: await sha256Bytes(bytes) });
  }
  for (const [path, content] of Object.entries(extra)) {
    files[path] = content;
    manifest.files.push({ path, size: new TextEncoder().encode(content).length, sha256: await sha256(content) });
  }
  files[MANIFEST_PATH] = JSON.stringify(manifest, null, 2);
  const bytes = zipFiles(files);
  const bad = await verifyExport(bytes, manifest);
  if (bad) throw new ExportVerificationError(bad);
  return { bytes, fileName: exportFileName(now), manifest };
}

/** Re-reads the zip and checks every manifest entry's hash. Returns the first failing path, or null. */
export async function verifyExport(bytes: Uint8Array, manifest: ExportManifest): Promise<string | null> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    return manifest.files[0]?.path ?? MANIFEST_PATH;
  }
  if (!entries[MANIFEST_PATH]) return MANIFEST_PATH;
  for (const f of manifest.files) {
    const data = entries[f.path];
    if (!data || data.length !== f.size) return f.path;
    if ((await sha256Bytes(data)) !== f.sha256) return f.path;
  }
  return null;
}
