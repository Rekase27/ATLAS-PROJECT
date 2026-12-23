import { describe, expect, it } from 'vitest';
import { NoteIndex } from '../../src/notes/noteIndex';
import { applyFolderRename, planFolderRename } from '../../src/notes/rename';
import { MemoryStorage } from '../../src/storage/memory';
import { FileExistsError } from '../../src/storage/types';
import { buildTree } from '../../src/vault/tree';
import { Vault } from '../../src/vault/vault';

async function setup(files: Record<string, string>) {
  const storage = new MemoryStorage();
  for (const [p, c] of Object.entries(files)) await storage.writeText(p, c);
  const vault = new Vault(storage, () => new Date(2026, 11, 23, 9, 0, 0));
  const index = NoteIndex.fromEntries(
    await Promise.all((await vault.listNotes()).map(async (p) => ({ path: p, content: await storage.readText(p) }))),
  );
  return { storage, vault, index };
}

describe('folders', () => {
  it('creates an empty folder that shows in the tree, and refuses duplicates and reserved names', async () => {
    const { storage, vault } = await setup({ 'A.md': '' });
    await vault.createFolder('Projects/Ideas');
    const tree = buildTree(await storage.list());
    expect(tree.map((n) => n.path)).toEqual(['Projects', 'A.md']);
    expect(tree[0]!.children.map((n) => n.path)).toEqual(['Projects/Ideas']);
    await expect(vault.createFolder('Projects/Ideas')).rejects.toBeInstanceOf(FileExistsError);
    await expect(vault.createFolder('.trash/x')).rejects.toThrow(/reserved/);
    await expect(vault.createFolder('../x')).rejects.toThrow();
  });

  it('moves a folder with notes, other files and empty subfolders, and never overwrites', async () => {
    const { storage, vault } = await setup({ 'Old/A.md': 'a', 'Old/Sub/B.md': 'b', 'Old/pic.png': 'img', 'New/A.md': 'taken' });
    await storage.makeDir('Old/Empty');
    // A clash anywhere means nothing moves.
    await expect(vault.moveFolder('Old', 'New')).rejects.toBeInstanceOf(FileExistsError);
    expect(await storage.readText('Old/A.md')).toBe('a');
    await expect(vault.moveFolder('Old', 'Old/Inner')).rejects.toThrow(/into itself/);
    const moves = await vault.moveFolder('Old', 'Archive/Old');
    expect(moves.map((m) => m.to).sort()).toEqual(['Archive/Old/A.md', 'Archive/Old/Sub/B.md', 'Archive/Old/pic.png']);
    expect(await storage.readText('Archive/Old/Sub/B.md')).toBe('b');
    expect(await vault.folderExists('Archive/Old/Empty')).toBe(true);
    expect(await vault.folderExists('Old')).toBe(false);
    expect((await storage.list()).filter((e) => e.path.startsWith('Old')).length).toBe(0);
  });

  it('moves a folder to the Trash, where each file can be restored', async () => {
    const { storage, vault } = await setup({ 'F/A.md': 'a', 'F/G/B.md': 'b', 'Keep.md': 'k' });
    const trashed = await vault.trashFolder('F');
    expect(trashed.sort()).toEqual(['F/A.md', 'F/G/B.md']);
    expect(await vault.folderExists('F')).toBe(false);
    const items = await vault.listTrash();
    expect(items.map((i) => i.original).sort()).toEqual(['F/A.md', 'F/G/B.md']);
    await vault.restoreFromTrash(items.find((i) => i.original === 'F/G/B.md')!.trashPath);
    expect(await storage.readText('F/G/B.md')).toBe('b');
    expect(await storage.readText('Keep.md')).toBe('k');
  });

  it('renaming a folder updates links to the notes in it, keeping each link style', async () => {
    const { vault, index } = await setup({
      'Specs/Handover.md': '# Handover',
      'Specs/Deep/Contract.md': 'See [[Handover]]',
      'Home.md': 'Links: [[Handover]], [[Specs/Deep/Contract|the contract]], [[Unrelated]]',
      'Unrelated.md': '',
    });
    const plan = planFolderRename(index, 'Specs', 'NEXUS/Specs');
    expect(plan.moves.length).toBe(2);
    expect(plan.affected.map((a) => a.path).sort()).toEqual(['Home.md', 'Specs/Deep/Contract.md']);
    const res = await applyFolderRename(vault, index, plan, true);
    expect(res.failed).toEqual([]);
    expect((await vault.read('Home.md')).content).toBe('Links: [[Handover]], [[NEXUS/Specs/Deep/Contract|the contract]], [[Unrelated]]');
    expect((await vault.read('NEXUS/Specs/Deep/Contract.md')).content).toBe('See [[Handover]]');
  });
});
