import { describe, expect, it } from 'vitest';
import { buildTree, noteTitle, toNotePath } from '../../src/vault/tree';

describe('buildTree', () => {
  it('nests notes, sorts folders first with natural order, hides reserved and non-md files', () => {
    const tree = buildTree([
      { path: 'b.md', kind: 'file' },
      { path: 'Note 10.md', kind: 'file' },
      { path: 'Note 2.md', kind: 'file' },
      { path: 'img.png', kind: 'file' },
      { path: 'Projects', kind: 'directory' },
      { path: 'Projects/Atlas.md', kind: 'file' },
      { path: 'Empty', kind: 'directory' },
      { path: '.trash', kind: 'directory' },
      { path: '.trash/x/old.md', kind: 'file' },
      { path: '.atlas/canvas/c.json', kind: 'file' },
    ]);
    expect(tree.map((n) => n.name)).toEqual(['Empty', 'Projects', 'b.md', 'Note 2.md', 'Note 10.md']);
    expect(tree[1]?.children.map((n) => n.path)).toEqual(['Projects/Atlas.md']);
  });
  it('creates implied parent folders', () => {
    const tree = buildTree([{ path: 'a/b/c.md', kind: 'file' }]);
    expect(tree[0]?.path).toBe('a');
    expect(tree[0]?.children[0]?.path).toBe('a/b');
    expect(tree[0]?.children[0]?.children[0]?.path).toBe('a/b/c.md');
  });
});

describe('note naming helpers', () => {
  it('noteTitle strips folder and extension', () => expect(noteTitle('a/My Note.md')).toBe('My Note'));
  it('toNotePath adds .md and trims', () => {
    expect(toNotePath('  Projects/Idea ')).toBe('Projects/Idea.md');
    expect(toNotePath('x.MD')).toBe('x.MD');
    expect(toNotePath('/abs')).toBe('abs.md');
  });
});
