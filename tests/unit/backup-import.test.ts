import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { buildExport } from '../../src/backup/export';
import { ImportLimitError, applyImport, planImport } from '../../src/backup/import';
import { readZip } from '../../src/backup/zip';

const NOW = new Date(2026, 11, 13, 10, 0, 0);
const COPY = (name: string) => `${name} (imported 2026-12-13).md`;

function zip(files: Record<string, string | Uint8Array>): Uint8Array {
  const input: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) input[k] = typeof v === 'string' ? strToU8(v) : v;
  return zipSync(input);
}

async function vaultWith(files: Record<string, string>, storage = new MemoryStorage()) {
  for (const [p, c] of Object.entries(files)) await storage.writeText(p, c);
  return { vault: new Vault(storage, () => NOW), storage };
}

const byPath = (plan: Awaited<ReturnType<typeof planImport>>) => Object.fromEntries(plan.entries.map((e) => [e.path, e]));

describe('planImport / applyImport (merge)', () => {
  it('adds new files, skips identical ones and saves differing ones as copies', async () => {
    const { vault, storage } = await vaultWith({ 'A.md': 'a', 'B.md': 'b' });
    const plan = await planImport(vault, zip({ 'A.md': 'a', 'B.md': 'B2', 'C.md': 'c' }), NOW);
    const e = byPath(plan);
    expect(e['A.md']!.status).toBe('identical');
    expect(e['B.md']!.status).toBe('differs');
    expect(e['B.md']!.copyPath).toBe(COPY('B'));
    expect(e['C.md']!.status).toBe('new');
    expect(await storage.exists('C.md')).toBe(false); // planning writes nothing
    const r = await applyImport(vault, plan);
    expect(r.failed).toBeNull();
    expect(r.written.sort()).toEqual([COPY('B'), 'C.md'].sort());
    expect(r.copies).toEqual([COPY('B')]);
    expect(await storage.readText('B.md')).toBe('b');
    expect(await storage.readText(COPY('B'))).toBe('B2');
    expect(await storage.readText('C.md')).toBe('c');
  });

  it('matches existing files case-insensitively and never creates a case twin', async () => {
    const { vault, storage } = await vaultWith({ 'Note.md': 'mine' });
    const plan = await planImport(vault, zip({ 'note.md': 'theirs' }), NOW);
    expect(plan.entries[0]!.status).toBe('differs');
    await applyImport(vault, plan);
    expect(await storage.exists('note.md')).toBe(false);
    expect(await storage.readText('Note.md')).toBe('mine');
    expect(await storage.readText(COPY('note'))).toBe('theirs');
  });

  it('treats a decomposed (NFD) name as the same note as the composed one', async () => {
    const { vault } = await vaultWith({ 'Café.md': 'x' });
    const plan = await planImport(vault, zip({ 'Cafe\u0301.md': 'x' }), NOW);
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0]!.status).toBe('identical');
  });

  it('ignores a byte-order mark when comparing', async () => {
    const { vault } = await vaultWith({ 'A.md': 'a' });
    const plan = await planImport(vault, zip({ 'A.md': '\uFEFFa' }), NOW);
    expect(plan.entries[0]!.status).toBe('identical');
  });

  it('strips one shared top-level folder and silently ignores Mac metadata', async () => {
    const { vault } = await vaultWith({});
    const plan = await planImport(
      vault,
      zip({ 'MyVault/A.md': 'a', 'MyVault/Sub/B.md': 'b', '__MACOSX/MyVault/._A.md': 'x', 'MyVault/.DS_Store': 'x' }),
      NOW,
    );
    expect(plan.entries.map((e) => e.path).sort()).toEqual(['A.md', 'Sub/B.md']);
    expect(plan.skipped).toEqual([]);
  });

  it('does not strip .atlas when a vault holds only canvases', async () => {
    const { vault } = await vaultWith({});
    const plan = await planImport(vault, zip({ '.atlas/canvas/X.canvas': '{"nodes":[],"edges":[]}' }), NOW);
    expect(plan.entries.map((e) => [e.path, e.kind])).toEqual([['.atlas/canvas/X.canvas', 'canvas']]);
  });

  it('reports unsafe and unsupported entries and never writes them', async () => {
    const { vault, storage } = await vaultWith({ 'Keep.md': 'k' });
    const plan = await planImport(
      vault,
      zip({
        'Keep.md': 'k',
        '../evil.md': 'x',
        '/abs.md': 'x',
        'C:\\x.md': 'x',
        'a\\b.md': 'x',
        '.trash/2026-01-01_000000/x.md': 'x',
        '.atlas/other.json': 'x',
        'report.pdf': 'x',
      }),
      NOW,
    );
    const reasons = Object.fromEntries(plan.skipped.map((s) => [s.name, s.reason]));
    expect(reasons['../evil.md']).toBe('unsafe path');
    expect(reasons['/abs.md']).toBe('unsafe path');
    expect(reasons['C:\\x.md']).toBe('unsafe path');
    expect(reasons['a\\b.md']).toBe('unsafe path');
    expect(reasons['.trash/2026-01-01_000000/x.md']).toBe('not a note or canvas');
    expect(reasons['.atlas/other.json']).toBe('not a note or canvas');
    expect(reasons['report.pdf']).toBe('not a note or canvas');
    await applyImport(vault, plan);
    expect((await storage.list()).filter((e) => e.kind === 'file').map((e) => e.path)).toEqual(['Keep.md']);
  });

  it('skips damaged canvases and files that are not UTF-8 text', async () => {
    const { vault } = await vaultWith({});
    const plan = await planImport(vault, zip({ '.atlas/canvas/X.canvas': '{bad', 'x.md': new Uint8Array([0xff, 0xfe, 0x00]) }), NOW);
    const reasons = Object.fromEntries(plan.skipped.map((s) => [s.name, s.reason]));
    expect(reasons['.atlas/canvas/X.canvas']).toBe('damaged canvas');
    expect(reasons['x.md']).toBe('not text');
    expect(plan.entries).toEqual([]);
  });

  it('reads exportedAt from the manifest and does not import the manifest itself', async () => {
    const { vault: src } = await vaultWith({ 'A.md': 'a' });
    const { bytes } = await buildExport(src, NOW, 'test');
    const { vault } = await vaultWith({});
    const plan = await planImport(vault, bytes, NOW);
    expect(plan.exportedAt).toBe(NOW.toISOString());
    expect(plan.entries.map((e) => e.path)).toEqual(['A.md']);
  });

  it('writes a copy if a "new" file appeared after the preview', async () => {
    const { vault, storage } = await vaultWith({});
    const plan = await planImport(vault, zip({ 'C.md': 'from zip' }), NOW);
    await storage.writeText('C.md', 'made meanwhile');
    const r = await applyImport(vault, plan);
    expect(await storage.readText('C.md')).toBe('made meanwhile');
    expect(r.written).toEqual([COPY('C')]);
    expect(await storage.readText(COPY('C'))).toBe('from zip');
  });

  it('stops at the first failed write and reports what was written', async () => {
    class FullAfterOne extends MemoryStorage {
      writes = 0;
      override async writeText(path: string, content: string) {
        if (++this.writes === 2) throw new DOMException('full', 'QuotaExceededError');
        return super.writeText(path, content);
      }
    }
    const storage = new FullAfterOne();
    await storage.writeText('Existing.md', 'e');
    storage.writes = 0;
    const vault = new Vault(storage, () => NOW);
    const plan = await planImport(vault, zip({ 'A.md': 'a', 'B.md': 'b', 'C.md': 'c', 'Existing.md': 'other' }), NOW);
    const r = await applyImport(vault, plan);
    expect(r.written).toHaveLength(1);
    expect(r.failed?.path).toBeTruthy();
    expect(r.failed?.error).toMatch(/full/);
    expect(await storage.readText('Existing.md')).toBe('e');
  });

  it('enforces size limits before unpacking', () => {
    const bytes = zip({ 'big.md': 'x'.repeat(60) });
    expect(() => readZip(bytes, { zipBytes: 1000, totalBytes: 50, fileBytes: 40 })).toThrow(ImportLimitError);
    expect(() => readZip(bytes, { zipBytes: 10, totalBytes: 500, fileBytes: 400 })).toThrow(ImportLimitError);
    expect(readZip(bytes, { zipBytes: 1000, totalBytes: 500, fileBytes: 400 })).toHaveLength(1);
  });

  it('refuses archives with too many files before unpacking them', () => {
    const bytes = zip({ 'a.md': 'a', 'b.md': 'b', 'c.md': 'c' });
    const limits = { zipBytes: 1000, totalBytes: 500, fileBytes: 400 };
    expect(() => readZip(bytes, { ...limits, files: 2 })).toThrow(/more than 2 files/);
    expect(readZip(bytes, { ...limits, files: 3 })).toHaveLength(3);
  });

  it('treats an export of an empty vault as nothing to import', async () => {
    const { vault: src } = await vaultWith({});
    const { bytes } = await buildExport(src, NOW, 'test');
    const { vault } = await vaultWith({ 'A.md': 'a' });
    const plan = await planImport(vault, bytes, NOW);
    expect(plan.entries).toEqual([]);
    expect(plan.skipped).toEqual([]);
  });

  it('round-trips a whole vault into an empty one', async () => {
    const { vault: src, storage: s1 } = await vaultWith({
      'A.md': '---\ntags: [x]\n---\n# A\r\n[[B]] é',
      'Deep/Folder/B.md': 'b',
      '.atlas/canvas/Map.canvas': '{"nodes":[],"edges":[]}',
    });
    const { bytes } = await buildExport(src, NOW, 'test');
    const { vault: dst, storage: s2 } = await vaultWith({});
    const r = await applyImport(dst, await planImport(dst, bytes, NOW));
    expect(r.written).toHaveLength(3);
    for (const p of ['A.md', 'Deep/Folder/B.md', '.atlas/canvas/Map.canvas']) expect(await s2.readText(p)).toBe(await s1.readText(p));
  });
});
