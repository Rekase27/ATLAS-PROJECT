import { describe, expect, it } from 'vitest';
import { applyReply, saveAsNew, undoApply } from '../../src/ai/apply';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';

const clock = () => new Date(2026, 11, 14, 9, 30, 0);

/** Like OPFS when storage is full, but only for new files under .trash/: created empty, then the write fails. */
class FullTrash extends MemoryStorage {
  override async writeText(path: string, content: string): Promise<void> {
    if (path.startsWith('.trash/')) {
      await super.writeText(path, '');
      throw new DOMException('full', 'QuotaExceededError');
    }
    return super.writeText(path, content);
  }
}

async function setup(storage = new MemoryStorage()) {
  const vault = new Vault(storage, clock);
  const snap = await vault.create('Projects/A.md', 'old');
  return { storage, vault, snap };
}

describe('applyReply', () => {
  it('changes the note and keeps the previous text in the Trash', async () => {
    const { vault, snap } = await setup();
    const r = await applyReply(vault, 'Projects/A.md', 'new', snap.hash);
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(r.before).toBe('old');
    expect(r.beforeTrashPath).toBe('.trash/2026-12-14_093000/Projects/A (before Claude).md');
    expect((await vault.read('Projects/A.md')).content).toBe('new');
    expect(r.hash).toBe((await vault.read('Projects/A.md')).hash);
    const trash = await vault.listTrash();
    expect(trash.map((t) => t.original)).toEqual(['Projects/A (before Claude).md']);
    // Restoring the copy puts it beside the note; it never replaces the note.
    expect(await vault.restoreFromTrash(r.beforeTrashPath)).toBe('Projects/A (before Claude).md');
    expect((await vault.read('Projects/A.md')).content).toBe('new');
    expect((await vault.read('Projects/A (before Claude).md')).content).toBe('old');
  });

  it('refuses when the note changed since the comparison was made', async () => {
    const { vault, snap } = await setup();
    await vault.save('Projects/A.md', 'typed elsewhere', snap.hash);
    const r = await applyReply(vault, 'Projects/A.md', 'new', snap.hash);
    expect(r.status).toBe('stale');
    if (r.status === 'stale') expect(r.current.content).toBe('typed elsewhere');
    expect((await vault.read('Projects/A.md')).content).toBe('typed elsewhere');
    expect(await vault.listTrash()).toEqual([]);
  });

  it('does nothing when the reply is identical', async () => {
    const { vault, snap } = await setup();
    expect(await applyReply(vault, 'Projects/A.md', 'old', snap.hash)).toEqual({ status: 'unchanged' });
    expect(await vault.listTrash()).toEqual([]);
  });

  it('applies nothing when the previous version cannot be kept', async () => {
    const { storage, vault, snap } = await setup(new FullTrash());
    await expect(applyReply(vault, 'Projects/A.md', 'new', snap.hash)).rejects.toThrow();
    expect((await vault.read('Projects/A.md')).content).toBe('old');
    expect((await storage.list('.trash')).filter((e) => e.kind === 'file')).toEqual([]);
  });

  it('keeps both previous versions when applying twice in the same second', async () => {
    const { vault, snap } = await setup();
    const r1 = await applyReply(vault, 'Projects/A.md', 'v2', snap.hash);
    if (r1.status !== 'applied') throw new Error('not applied');
    const r2 = await applyReply(vault, 'Projects/A.md', 'v3', r1.hash);
    if (r2.status !== 'applied') throw new Error('not applied');
    expect(r2.beforeTrashPath).toBe('.trash/2026-12-14_093000/Projects/A (before Claude) (dup).md');
    const contents = await Promise.all((await vault.listTrash()).map(async (t) => (await vault.storage.readText(t.trashPath))));
    expect(contents.sort()).toEqual(['old', 'v2']);
  });
});

describe('undoApply', () => {
  it('puts the previous text back', async () => {
    const { vault, snap } = await setup();
    const r = await applyReply(vault, 'Projects/A.md', 'new', snap.hash);
    if (r.status !== 'applied') throw new Error('not applied');
    const u = await undoApply(vault, 'Projects/A.md', r.before, r.hash);
    expect(u.status).toBe('undone');
    expect((await vault.read('Projects/A.md')).content).toBe('old');
  });
  it('refuses when the note was edited after applying', async () => {
    const { vault, snap } = await setup();
    const r = await applyReply(vault, 'Projects/A.md', 'new', snap.hash);
    if (r.status !== 'applied') throw new Error('not applied');
    await vault.save('Projects/A.md', 'typed', r.hash);
    expect(await undoApply(vault, 'Projects/A.md', r.before, r.hash)).toEqual({ status: 'changed' });
    expect((await vault.read('Projects/A.md')).content).toBe('typed');
  });
});

describe('saveAsNew', () => {
  it('creates a numbered copy beside the note', async () => {
    const { vault } = await setup();
    expect(await saveAsNew(vault, 'Projects/A.md', 'x')).toBe('Projects/A (Claude).md');
    expect(await saveAsNew(vault, 'Projects/A.md', 'y')).toBe('Projects/A (Claude 2).md');
    expect((await vault.read('Projects/A.md')).content).toBe('old');
    expect((await vault.read('Projects/A (Claude).md')).content).toBe('x');
  });
});

describe('apply errors say what happened', () => {
  it('a failed note save after the copy was kept is not reported as a failed copy', async () => {
    const { BeforeCopyError } = await import('../../src/ai/apply');
    class FullNote extends MemoryStorage {
      override async writeText(path: string, content: string): Promise<void> {
        if (path === 'Projects/A.md' && content === 'new') throw new DOMException('full', 'QuotaExceededError');
        return super.writeText(path, content);
      }
    }
    const { vault, snap } = await setup(new FullNote());
    const err = await applyReply(vault, 'Projects/A.md', 'new', snap.hash).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(BeforeCopyError);
    expect((await vault.listTrash()).length).toBe(1);
    const { vault: v2, snap: s2 } = await setup(new FullTrash());
    expect(await applyReply(v2, 'Projects/A.md', 'new', s2.hash).catch((e: unknown) => e)).toBeInstanceOf(BeforeCopyError);
  });
});
