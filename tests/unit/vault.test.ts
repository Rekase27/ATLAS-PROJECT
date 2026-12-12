import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { FileExistsError } from '../../src/storage/types';
import { NotAMarkdownNoteError, Vault } from '../../src/vault/vault';

const fixed = () => new Date(2026, 11, 12, 9, 5, 7);

describe('Vault', () => {
  let storage: MemoryStorage;
  let vault: Vault;
  beforeEach(() => {
    storage = new MemoryStorage();
    vault = new Vault(storage, fixed);
  });

  it('creates notes and never overwrites on create', async () => {
    await vault.create('Ideas/One.md', '# One');
    await expect(vault.create('Ideas/One.md', 'other')).rejects.toBeInstanceOf(FileExistsError);
    expect(await storage.readText('Ideas/One.md')).toBe('# One');
  });

  it('only accepts .md notes outside reserved folders', async () => {
    await expect(vault.create('x.txt')).rejects.toBeInstanceOf(NotAMarkdownNoteError);
    await expect(vault.create('.atlas/x.md')).rejects.toThrow(/reserved/);
  });

  it('saves when the base hash matches', async () => {
    const n = await vault.create('a.md', 'v1');
    const r = await vault.save('a.md', 'v2', n.hash);
    expect(r.status).toBe('saved');
    expect(await storage.readText('a.md')).toBe('v2');
    const again = await vault.save('a.md', 'v2', 'stale');
    expect(again.status).toBe('unchanged');
  });

  it('writes a conflict copy instead of overwriting a note changed elsewhere', async () => {
    const n = await vault.create('Notes/a.md', 'v1');
    await storage.writeText('Notes/a.md', 'changed elsewhere');
    const r = await vault.save('Notes/a.md', 'my edit', n.hash);
    expect(r).toMatchObject({ status: 'conflict', conflictPath: 'Notes/a (conflict 2026-12-12 090507).md' });
    expect(await storage.readText('Notes/a.md')).toBe('changed elsewhere');
    expect(await storage.readText('Notes/a (conflict 2026-12-12 090507).md')).toBe('my edit');
    const r2 = await vault.save('Notes/a.md', 'my edit 2', n.hash);
    expect(r2).toMatchObject({ conflictPath: 'Notes/a (conflict 2026-12-12 090507 2).md' });
  });

  it('trash moves notes into .trash and keeps the content', async () => {
    await vault.create('Folder/a.md', 'keep me');
    const dest = await vault.trash('Folder/a.md');
    expect(dest).toBe('.trash/2026-12-12_090507/Folder/a.md');
    expect(await storage.exists('Folder/a.md')).toBe(false);
    expect(await storage.readText(dest)).toBe('keep me');
    await vault.create('Folder/a.md', 'second');
    const dest2 = await vault.trash('Folder/a.md');
    expect(dest2).not.toBe(dest);
    expect(await storage.readText(dest)).toBe('keep me');
  });

  it('listNotes excludes reserved folders and non-markdown files', async () => {
    await vault.create('b.md');
    await vault.create('a/c.md');
    await storage.writeText('.atlas/canvas/x.json', '{}');
    await storage.writeText('img.png', '');
    await vault.trash('b.md');
    expect(await vault.listNotes()).toEqual(['a/c.md']);
  });

  it('rename refuses to overwrite', async () => {
    await vault.create('a.md', 'A');
    await vault.create('b.md', 'B');
    await expect(vault.rename('a.md', 'b.md')).rejects.toBeInstanceOf(FileExistsError);
    await vault.rename('a.md', 'z/a.md');
    expect(await vault.listNotes()).toEqual(['b.md', 'z/a.md']);
  });
});
