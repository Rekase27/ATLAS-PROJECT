import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { FileExistsError, FileNotFoundError } from '../../src/storage/types';

describe('MemoryStorage', () => {
  it('reads, writes, stats and lists', async () => {
    const s = new MemoryStorage();
    await s.writeText('a/b/c.md', 'hello');
    await s.writeText('root.md', 'x');
    expect(await s.readText('a/b/c.md')).toBe('hello');
    expect((await s.stat('a/b/c.md')).size).toBe(5);
    expect(await s.list()).toEqual([
      { path: 'a', kind: 'directory' },
      { path: 'a/b', kind: 'directory' },
      { path: 'a/b/c.md', kind: 'file' },
      { path: 'root.md', kind: 'file' },
    ]);
    expect(await s.list('a')).toEqual([
      { path: 'a/b', kind: 'directory' },
      { path: 'a/b/c.md', kind: 'file' },
    ]);
  });
  it('errors on missing files', async () => {
    const s = new MemoryStorage();
    await expect(s.readText('nope.md')).rejects.toBeInstanceOf(FileNotFoundError);
    await expect(s.removeFile('nope.md')).rejects.toBeInstanceOf(FileNotFoundError);
  });
  it('move refuses to overwrite', async () => {
    const s = new MemoryStorage();
    await s.writeText('a.md', 'A');
    await s.writeText('b.md', 'B');
    await expect(s.move('a.md', 'b.md')).rejects.toBeInstanceOf(FileExistsError);
    expect(await s.readText('b.md')).toBe('B');
    await s.move('a.md', 'c.md');
    expect(await s.exists('a.md')).toBe(false);
    expect(await s.readText('c.md')).toBe('A');
  });
});
