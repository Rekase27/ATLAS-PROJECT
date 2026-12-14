import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { parseTrashPath } from '../../src/vault/trash';

const at = (h: number, m = 0, s = 0) => () => new Date(2026, 11, 13, h, m, s);

describe('parseTrashPath', () => {
  it('parses stamp, local time and original path', () => {
    const p = parseTrashPath('.trash/2026-12-13_101500/Projects/A.md');
    expect(p?.stamp).toBe('2026-12-13_101500');
    expect(p?.original).toBe('Projects/A.md');
    expect(p?.trashedAt.getTime()).toBe(new Date(2026, 11, 13, 10, 15, 0).getTime());
  });
  it('rejects anything else', () => {
    expect(parseTrashPath('Projects/A.md')).toBeNull();
    expect(parseTrashPath('.trash/bad/A.md')).toBeNull();
    expect(parseTrashPath('.trash/2026-12-13_101500')).toBeNull();
  });
});

describe('Vault trash', () => {
  async function setup() {
    const storage = new MemoryStorage();
    const vault = new Vault(storage, at(10, 15));
    await vault.create('Projects/A.md', 'alpha é');
    await vault.createCanvas('.atlas/canvas/Board.canvas', '{"nodes":[],"edges":[]}');
    return { storage, vault };
  }

  it('lists trashed notes and canvases with kind, original path and size', async () => {
    const { vault } = await setup();
    await vault.trash('Projects/A.md');
    await vault.trashCanvas('.atlas/canvas/Board.canvas');
    const items = await vault.listTrash();
    expect(items).toHaveLength(2);
    const note = items.find((i) => i.kind === 'note')!;
    expect(note.original).toBe('Projects/A.md');
    expect(note.size).toBe(new TextEncoder().encode('alpha é').length);
    expect(note.trashedAt.getTime()).toBe(new Date(2026, 11, 13, 10, 15).getTime());
    expect(items.find((i) => i.kind === 'canvas')!.original).toBe('.atlas/canvas/Board.canvas');
  });

  it('lists newest first', async () => {
    const storage = new MemoryStorage();
    let clock = at(9);
    const vault = new Vault(storage, () => clock());
    await vault.create('Old.md', 'o');
    await vault.create('New.md', 'n');
    await vault.trash('Old.md');
    clock = at(11);
    await vault.trash('New.md');
    expect((await vault.listTrash()).map((i) => i.original)).toEqual(['New.md', 'Old.md']);
  });

  it('restores to the original path', async () => {
    const { vault, storage } = await setup();
    const t = await vault.trash('Projects/A.md');
    expect(await vault.restoreFromTrash(t)).toBe('Projects/A.md');
    expect(await storage.readText('Projects/A.md')).toBe('alpha é');
    expect(await vault.listTrash()).toEqual([]);
  });

  it('restores beside an existing file instead of overwriting it', async () => {
    const { vault, storage } = await setup();
    const t = await vault.trash('Projects/A.md');
    await vault.create('Projects/A.md', 'new one');
    expect(await vault.restoreFromTrash(t)).toBe('Projects/A (restored).md');
    expect(await storage.readText('Projects/A.md')).toBe('new one');
    expect(await storage.readText('Projects/A (restored).md')).toBe('alpha é');
  });

  it('treats a case-different existing file as taken', async () => {
    const { vault, storage } = await setup();
    const t = await vault.trash('Projects/A.md');
    await vault.create('Projects/a.md', 'lower');
    expect(await vault.restoreFromTrash(t)).toBe('Projects/A (restored).md');
    expect(await storage.readText('Projects/a.md')).toBe('lower');
  });

  it('restores a canvas into .atlas/canvas', async () => {
    const { vault } = await setup();
    const t = await vault.trashCanvas('.atlas/canvas/Board.canvas');
    expect(await vault.restoreFromTrash(t)).toBe('.atlas/canvas/Board.canvas');
    expect(await vault.listCanvases()).toEqual(['.atlas/canvas/Board.canvas']);
  });

  it('restores two copies trashed in the same second without losing either', async () => {
    const { vault, storage } = await setup();
    const t1 = await vault.trash('Projects/A.md');
    await vault.create('Projects/A.md', 'second');
    const t2 = await vault.trash('Projects/A.md');
    expect(t2).not.toBe(t1);
    const r1 = await vault.restoreFromTrash(t1);
    const r2 = await vault.restoreFromTrash(t2);
    expect(r1).toBe('Projects/A.md');
    expect(r2).not.toBe(r1);
    expect([await storage.readText(r1), await storage.readText(r2)].sort()).toEqual(['alpha é', 'second']);
  });

  it('refuses to delete or restore paths outside the trash', async () => {
    const { vault, storage } = await setup();
    await expect(vault.deleteFromTrash('Projects/A.md')).rejects.toThrow();
    await expect(vault.restoreFromTrash('Projects/A.md')).rejects.toThrow();
    expect(await storage.readText('Projects/A.md')).toBe('alpha é');
  });

  it('deletes one item forever', async () => {
    const { vault, storage } = await setup();
    const t = await vault.trash('Projects/A.md');
    await vault.deleteFromTrash(t);
    expect(await storage.exists(t)).toBe(false);
    expect(await vault.listTrash()).toEqual([]);
  });

  it('empties the trash and leaves everything else alone', async () => {
    const { vault, storage } = await setup();
    await vault.create('Keep.md', 'k');
    await vault.create('B.md', 'b');
    await vault.trash('Projects/A.md');
    await vault.trash('B.md');
    await vault.trashCanvas('.atlas/canvas/Board.canvas');
    expect(await vault.emptyTrash()).toBe(3);
    expect((await storage.list('.trash')).filter((e) => e.kind === 'file')).toEqual([]);
    expect(await storage.readText('Keep.md')).toBe('k');
    expect(await vault.listTrash()).toEqual([]);
  });

  it('availablePath numbers labels', async () => {
    const { vault } = await setup();
    expect(await vault.availablePath('Projects/A.md', 'restored')).toBe('Projects/A (restored).md');
  });
});

describe('MemoryStorage.removeEmptyDir', () => {
  it('throws when the directory still has files and succeeds once empty', async () => {
    const s = new MemoryStorage();
    await s.writeText('x/a.md', 'a');
    await expect(s.removeEmptyDir('x')).rejects.toThrow(/not empty/);
    await s.removeFile('x/a.md');
    await expect(s.removeEmptyDir('x')).resolves.toBeUndefined();
  });
});

describe('concurrent restores', () => {
  it('two restores of the same name at once keep both versions', async () => {
    const storage = new MemoryStorage();
    let t = 10;
    const vault = new Vault(storage, () => new Date(2026, 11, 13, t++, 0, 0));
    await vault.create('A.md', 'first');
    await vault.trash('A.md');
    await vault.create('A.md', 'second');
    await vault.trash('A.md');
    const items = await vault.listTrash();
    expect(items).toHaveLength(2);
    const results = await Promise.allSettled(items.map((i) => vault.restoreFromTrash(i.trashPath)));
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    const texts = [await storage.readText('A.md'), await storage.readText('A (restored).md')].sort();
    expect(texts).toEqual(['first', 'second']);
  });
});
