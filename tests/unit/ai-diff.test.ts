import { describe, expect, it } from 'vitest';
import { diffLines, displayRows, hasChanges, type DiffRun } from '../../src/ai/diff';

const side = (runs: DiffRun[], drop: 'added' | 'removed') =>
  runs.filter((r) => r.kind !== drop).flatMap((r) => r.lines).join('\n');

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

describe('diffLines', () => {
  it('finds a changed line', () => {
    expect(diffLines('a\nb\nc', 'a\nB\nc')).toEqual([
      { kind: 'equal', lines: ['a'] },
      { kind: 'removed', lines: ['b'] },
      { kind: 'added', lines: ['B'] },
      { kind: 'equal', lines: ['c'] },
    ]);
  });
  it('identical text has no changes', () => {
    const r = diffLines('x\ny', 'x\ny');
    expect(r).toEqual([{ kind: 'equal', lines: ['x', 'y'] }]);
    expect(hasChanges(r)).toBe(false);
  });
  it('empty to text', () => {
    expect(diffLines('', 'x')).toEqual([
      { kind: 'removed', lines: [''] },
      { kind: 'added', lines: ['x'] },
    ]);
  });
  it('rebuilds both sides on random pairs, with no empty or repeated-kind runs', () => {
    const r = rng(7);
    for (let t = 0; t < 20; t++) {
      const make = () => Array.from({ length: Math.floor(r() * 30) }, () => 'abcde'[Math.floor(r() * 5)]).join('\n');
      const a = make();
      const b = make();
      const runs = diffLines(a, b);
      expect(side(runs, 'added')).toBe(a);
      expect(side(runs, 'removed')).toBe(b);
      for (let i = 0; i < runs.length; i++) {
        expect(runs[i]!.lines.length).toBeGreaterThan(0);
        if (i) expect(runs[i]!.kind).not.toBe(runs[i - 1]!.kind);
        if (runs[i]!.kind === 'removed' && i) expect(runs[i - 1]!.kind).not.toBe('added');
      }
    }
  });
  it('ignores Windows line endings and a trailing newline is one line', () => {
    expect(hasChanges(diffLines('a\r\nb', 'a\nb'))).toBe(false);
    const changed = diffLines('a\nb', 'a\nb\n').filter((x) => x.kind !== 'equal').flatMap((x) => x.lines);
    expect(changed.length).toBeLessThanOrEqual(1);
  });
  it('is fast on 2,000-line notes', () => {
    const a = Array.from({ length: 2000 }, (_, i) => `line ${i} with some words`);
    const b = a.map((l, i) => (i % 20 === 0 ? `${l} edited` : l));
    let t = performance.now();
    diffLines(a.join('\n'), b.join('\n'));
    expect(performance.now() - t).toBeLessThan(100);
    const c = a.map((l) => `other ${l}`);
    t = performance.now();
    const runs = diffLines(a.join('\n'), c.join('\n'));
    expect(performance.now() - t).toBeLessThan(500);
    expect(side(runs, 'removed')).toBe(c.join('\n'));
  });
});

describe('displayRows', () => {
  it('collapses unchanged lines far from a change', () => {
    const eq = Array.from({ length: 20 }, (_, i) => `e${i}`);
    const rows = displayRows([
      { kind: 'equal', lines: eq },
      { kind: 'removed', lines: ['old'] },
      { kind: 'added', lines: ['new'] },
      { kind: 'equal', lines: eq },
    ]);
    expect(rows).toEqual([
      { kind: 'skip', count: 18 },
      { kind: 'equal', text: 'e18' },
      { kind: 'equal', text: 'e19' },
      { kind: 'removed', text: 'old' },
      { kind: 'added', text: 'new' },
      { kind: 'equal', text: 'e0' },
      { kind: 'equal', text: 'e1' },
      { kind: 'skip', count: 18 },
    ]);
  });
  it('keeps short unchanged stretches between changes', () => {
    const rows = displayRows([
      { kind: 'removed', lines: ['a'] },
      { kind: 'equal', lines: ['1', '2', '3', '4', '5'] },
      { kind: 'added', lines: ['b'] },
    ]);
    // Hiding a single line saves nothing, so it is shown.
    expect(rows.filter((r) => r.kind === 'skip')).toEqual([]);
    expect(rows).toHaveLength(7);
  });
});
