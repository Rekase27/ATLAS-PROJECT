import { describe, expect, it } from 'vitest';
import { InvalidPathError, extname, isReserved, joinPath, normalizePath } from '../../src/storage/paths';

describe('normalizePath', () => {
  it('accepts normal relative paths', () => {
    expect(normalizePath('Notes/Idea.md')).toBe('Notes/Idea.md');
    expect(normalizePath('  a/b.md ')).toBe('a/b.md');
  });
  it.each(['', '/abs.md', '../x.md', 'a/../b.md', 'a//b.md', './a.md', 'a/b:c.md', 'a\\b.md', 'a/ b.md', 'x\u0000.md'])(
    'rejects %j',
    (p) => {
      expect(() => normalizePath(p)).toThrow(InvalidPathError);
    },
  );
  it('normalizes unicode to NFC so the same name is one file', () => {
    expect(normalizePath('Café.md')).toBe('Café.md');
  });
});

describe('helpers', () => {
  it('extname', () => {
    expect(extname('a/b.MD')).toBe('.MD');
    expect(extname('a/.hidden')).toBe('');
    expect(extname('a/noext')).toBe('');
  });
  it('joinPath skips empty segments', () => expect(joinPath('', 'a', 'b.md')).toBe('a/b.md'));
  it('isReserved', () => {
    expect(isReserved('.atlas/canvas/x.json')).toBe(true);
    expect(isReserved('.trash/x.md')).toBe(true);
    expect(isReserved('notes/.atlas.md')).toBe(false);
  });
});
