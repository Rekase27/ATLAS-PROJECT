import { describe, expect, it } from 'vitest';
import { LinkResolver } from '../../src/notes/links';
import { NoteIndex } from '../../src/notes/noteIndex';
import { applyRename, planRename } from '../../src/notes/rename';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';

describe('LinkResolver', () => {
  const r = new LinkResolver(['Inbox.md', 'Projects/Atlas.md', 'Archive/Old/Atlas.md', 'Café.md']);
  it('resolves by name (shortest path wins), by path suffix, case-insensitively', () => {
    expect(r.resolve('atlas')).toBe('Projects/Atlas.md');
    expect(r.resolve('Old/Atlas')).toBe('Archive/Old/Atlas.md');
    expect(r.resolve('Archive/Old/Atlas.md')).toBe('Archive/Old/Atlas.md');
    expect(r.resolve('INBOX')).toBe('Inbox.md');
    expect(r.resolve('Café')).toBe('Café.md');
    expect(r.resolve('Nope')).toBeNull();
    expect(r.resolve('Wrong/Atlas')).toBeNull();
  });
  it('linkTextFor uses the bare name only when it resolves back to the same note', () => {
    expect(r.linkTextFor('Projects/Atlas.md')).toBe('Atlas');
    expect(r.linkTextFor('Archive/Old/Atlas.md')).toBe('Archive/Old/Atlas');
    expect(r.linkTextFor('Inbox.md')).toBe('Inbox');
  });
});

describe('NoteIndex', () => {
  const idx = NoteIndex.fromEntries([
    { path: 'A.md', content: '[[B]] [[Missing]] #x' },
    { path: 'B.md', content: '[[A]] [[A]] #x #y' },
    { path: 'C.md', content: '[[b]]' },
  ]);
  it('computes outgoing links, backlinks and tags', () => {
    expect(idx.outgoing('A.md').map((l) => l.to)).toEqual(['B.md', null]);
    expect(idx.backlinks('B.md')).toEqual(['A.md', 'C.md']);
    expect(idx.backlinks('A.md')).toEqual(['B.md']);
    expect([...idx.tags().entries()]).toEqual([
      ['x', ['A.md', 'B.md']],
      ['y', ['B.md']],
    ]);
  });
  it('updates incrementally and invalidates resolution', () => {
    idx.update('Missing.md', '');
    expect(idx.outgoing('A.md').map((l) => l.to)).toEqual(['B.md', 'Missing.md']);
    idx.remove('Missing.md');
    expect(idx.outgoing('A.md').map((l) => l.to)).toEqual(['B.md', null]);
  });
  it('builds from a vault, identical to the source files', async () => {
    const v = new Vault(new MemoryStorage());
    await v.create('a.md', '[[b]]');
    await v.create('b.md', '');
    await v.storage.writeText('.trash/x/c.md', '[[b]]');
    const built = await NoteIndex.build(v);
    expect(built.paths).toEqual(['a.md', 'b.md']);
    expect(built.backlinks('b.md')).toEqual(['a.md']);
  });
});

describe('rename with link updates', () => {
  async function setup() {
    const v = new Vault(new MemoryStorage());
    await v.create('Old.md', 'self [[Old]]');
    await v.create('A.md', 'see [[Old]] and [[old#H|alias]] and `[[Old]]`');
    await v.create('B.md', 'see [[Folder/Old]] nope');
    await v.create('C.md', 'unrelated [[A]]');
    return { v, idx: await NoteIndex.build(v) };
  }

  it('plans and rewrites all referring notes, including self-links', async () => {
    const { v, idx } = await setup();
    const plan = planRename(idx, 'Old.md', 'Projects/New.md');
    expect(plan.affected).toEqual([
      { path: 'A.md', links: 2 },
      { path: 'Old.md', links: 1 },
    ]);
    const res = await applyRename(v, idx, plan, true);
    expect(res).toEqual({ updated: ['A.md', 'Projects/New.md'], canvases: [], conflicts: [], failed: [] });
    expect(await v.storage.readText('A.md')).toBe('see [[New]] and [[New#H|alias]] and `[[Old]]`');
    expect(await v.storage.readText('Projects/New.md')).toBe('self [[New]]');
    expect(await v.storage.readText('B.md')).toBe('see [[Folder/Old]] nope');
    expect(await v.storage.exists('Old.md')).toBe(false);
  });

  it('can rename without touching links', async () => {
    const { v, idx } = await setup();
    await applyRename(v, idx, planRename(idx, 'Old.md', 'New.md'), false);
    expect(await v.storage.readText('A.md')).toContain('[[Old]]');
  });

  it('refuses to overwrite an existing note', async () => {
    const { v, idx } = await setup();
    await expect(applyRename(v, idx, planRename(idx, 'Old.md', 'A.md'), true)).rejects.toThrow(/exists/);
    expect(await v.storage.readText('A.md')).toContain('see [[Old]]');
  });
});
