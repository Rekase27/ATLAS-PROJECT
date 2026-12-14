import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { MemoryStorage } from '../../src/storage/memory';
import { sha256 } from '../../src/storage/hash';
import { Vault } from '../../src/vault/vault';
import { MANIFEST_PATH, buildExport, exportFileName, verifyExport, type ExportManifest } from '../../src/backup/export';

const NOW = new Date(2026, 11, 13, 10, 0, 0);
const B = 'line one\r\nCafé ✓\r\n';

async function vaultWithFiles() {
  const vault = new Vault(new MemoryStorage(), () => NOW);
  await vault.create('A.md', '# A\n[[Projects/B]]');
  await vault.create('Projects/B.md', B);
  await vault.createCanvas('.atlas/canvas/C.canvas', '{"nodes":[],"edges":[]}');
  await vault.create('D.md', 'trashed');
  await vault.trash('D.md');
  return vault;
}

describe('exportFileName', () => {
  it('uses the local date', () => {
    expect(exportFileName(new Date(2026, 11, 3))).toBe('ATLAS-2026-12-03.zip');
  });
});

describe('buildExport', () => {
  it('zips notes and canvases byte-for-byte with a manifest, and leaves out the trash', async () => {
    const vault = await vaultWithFiles();
    const { bytes, fileName, manifest } = await buildExport(vault, NOW, 'test');
    expect(fileName).toBe('ATLAS-2026-12-13.zip');
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).sort()).toEqual(['.atlas/canvas/C.canvas', MANIFEST_PATH, 'A.md', 'Projects/B.md'].sort());
    expect(strFromU8(entries['Projects/B.md']!)).toBe(B);
    const stored = JSON.parse(strFromU8(entries[MANIFEST_PATH]!)) as ExportManifest;
    expect(stored).toEqual(manifest);
    expect(manifest.format).toBe('atlas-export');
    expect(manifest.version).toBe(1);
    expect(manifest.app).toBe('test');
    expect(manifest.exportedAt).toBe(NOW.toISOString());
    expect(manifest.files.map((f) => f.path).sort()).toEqual(['.atlas/canvas/C.canvas', 'A.md', 'Projects/B.md']);
    const b = manifest.files.find((f) => f.path === 'Projects/B.md')!;
    expect(b.sha256).toBe(await sha256(B));
    expect(b.size).toBe(new TextEncoder().encode(B).length);
  });

  it('exports an empty vault as a manifest-only zip', async () => {
    const vault = new Vault(new MemoryStorage(), () => NOW);
    const { bytes, manifest } = await buildExport(vault, NOW, 'test');
    expect(Object.keys(unzipSync(bytes))).toEqual([MANIFEST_PATH]);
    expect(manifest.files).toEqual([]);
  });
});

describe('verifyExport', () => {
  it('accepts a good zip and names the first mismatching or missing file', async () => {
    const vault = await vaultWithFiles();
    const { bytes, manifest } = await buildExport(vault, NOW, 'test');
    expect(await verifyExport(bytes, manifest)).toBeNull();
    const tampered = { ...manifest, files: manifest.files.map((f) => (f.path === 'A.md' ? { ...f, sha256: 'x' } : f)) };
    expect(await verifyExport(bytes, tampered)).toBe('A.md');
    const extra = { ...manifest, files: [...manifest.files, { path: 'Missing.md', size: 1, sha256: 'y' }] };
    expect(await verifyExport(bytes, extra)).toBe('Missing.md');
  });
});

describe('canvas extension case', () => {
  it('exports a canvas whose extension is upper case', async () => {
    const storage = new MemoryStorage();
    const vault = new Vault(storage, () => NOW);
    await vault.create('A.md', 'a');
    await storage.writeText('.atlas/canvas/X.CANVAS', '{"nodes":[],"edges":[]}');
    const { bytes } = await buildExport(vault, NOW, 'test');
    expect(Object.keys(unzipSync(bytes))).toContain('.atlas/canvas/X.CANVAS');
  });
});
