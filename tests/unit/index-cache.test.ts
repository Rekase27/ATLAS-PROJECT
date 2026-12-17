import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { NoteIndex } from '../../src/notes/noteIndex';
import { INDEX_CACHE_PATH, Vault } from '../../src/vault/vault';

describe('index cache', () => {
  it('round-trips search, links and tags', () => {
    const a = NoteIndex.fromEntries([
      { path: 'Alpha.md', content: '# Alpha\n\nSee [[Beta]] #garden' },
      { path: 'Beta.md', content: 'river mountain' },
    ]);
    const b = NoteIndex.fromCache(a.toCache())!;
    expect(b.paths).toEqual(['Alpha.md', 'Beta.md']);
    expect(b.query('river').map((h) => h.path)).toEqual(['Beta.md']);
    expect(b.backlinks('Beta.md')).toEqual(['Alpha.md']);
    expect([...b.tags().keys()]).toEqual(['garden']);
  });

  it('ignores a missing, damaged or other-version cache', () => {
    expect(NoteIndex.fromCache(null)).toBeNull();
    expect(NoteIndex.fromCache('{not json')).toBeNull();
    expect(NoteIndex.fromCache(JSON.stringify({ v: 999, notes: [] }))).toBeNull();
    expect(NoteIndex.fromCache(JSON.stringify({ v: 1, notes: [['a.md', 1, 'x']] }))).toBeNull();
  });

  it('journals edits so they can be replayed onto a fresh build', async () => {
    const storage = new MemoryStorage();
    const vault = new Vault(storage);
    await vault.create('A.md', 'old');
    const cached = NoteIndex.fromEntries([{ path: 'A.md', content: 'old' }]);
    cached.startJournal();
    const fresh = await NoteIndex.build(vault); // built before the edit lands
    const snap = await vault.read('A.md');
    await vault.save('A.md', 'new text', snap.hash);
    cached.update('A.md', 'new text');
    await vault.create('B.md', 'brand new');
    cached.update('B.md', 'brand new');
    await fresh.refresh(vault, cached.takeJournal());
    expect(fresh.get('A.md')?.content).toBe('new text');
    expect(fresh.get('B.md')?.content).toBe('brand new');
    expect(cached.takeJournal()).toEqual([]);
  });

  it('lives in .atlas, so it is never listed as a note or exported', async () => {
    const storage = new MemoryStorage();
    const vault = new Vault(storage);
    await vault.create('A.md', 'a');
    await vault.writeIndexCache('{}');
    expect(INDEX_CACHE_PATH.startsWith('.atlas/')).toBe(true);
    expect(await vault.listNotes()).toEqual(['A.md']);
    expect(await vault.readIndexCache()).toBe('{}');
  });
});
