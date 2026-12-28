import { describe, expect, it } from 'vitest';
import { canDrop, dropFolder } from '../../src/ui/FileTree';

describe('drag and drop targets', () => {
  it('a folder row is the folder; a note row is the note’s folder; empty space is the top', () => {
    expect(dropFolder({ path: 'A/B', kind: 'folder', parent: 'A' })).toBe('A/B');
    expect(dropFolder({ path: 'A/n.md', kind: 'note', parent: 'A' })).toBe('A');
    expect(dropFolder({ path: 'n.md', kind: 'note', parent: null })).toBe('');
    expect(dropFolder('root')).toBe('');
    expect(dropFolder(null)).toBeNull();
  });
  it('only moves that change something, and never a folder into itself', () => {
    expect(canDrop({ path: 'A/n.md', kind: 'note' }, 'A')).toBe(false); // same folder
    expect(canDrop({ path: 'A/n.md', kind: 'note' }, '')).toBe(true);
    expect(canDrop({ path: 'n.md', kind: 'note' }, '')).toBe(false);
    expect(canDrop({ path: 'A', kind: 'folder' }, 'A')).toBe(false);
    expect(canDrop({ path: 'A', kind: 'folder' }, 'A/B')).toBe(false);
    expect(canDrop({ path: 'A', kind: 'folder' }, 'AB')).toBe(true);
    expect(canDrop({ path: 'A/B', kind: 'folder' }, '')).toBe(true);
    expect(canDrop({ path: 'A', kind: 'folder' }, null)).toBe(false);
  });
});
