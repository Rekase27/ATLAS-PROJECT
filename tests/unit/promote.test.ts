import { describe, expect, it } from 'vitest';
import { addRelation, isValidRelationName } from '../../src/graph/promote';
import { parseNote } from '../../src/notes/markdown';

const ok = (r: ReturnType<typeof addRelation>) => {
  if (!r.ok) throw new Error(`expected ok, got: ${r.reason}`);
  return r;
};
/** Every original line survives unchanged and in order. */
const keepsLines = (before: string, after: string) => {
  const a = after.split('\n');
  let i = 0;
  for (const line of before.split('\n')) {
    while (i < a.length && a[i] !== line) i++;
    expect(i, `line kept: ${JSON.stringify(line)}`).toBeLessThan(a.length);
    i++;
  }
};

describe('isValidRelationName', () => {
  it('accepts simple names, refuses reserved and odd ones', () => {
    expect(isValidRelationName('related')).toBe(true);
    expect(isValidRelationName('part of')).toBe(true);
    expect(isValidRelationName('is_a-2')).toBe(true);
    for (const bad of ['', 'tags', 'Aliases', '1st', 'a:b', 'x'.repeat(41), ' lead']) expect(isValidRelationName(bad), bad).toBe(false);
  });
});

describe('addRelation', () => {
  it('creates frontmatter when there is none', () => {
    const r = ok(addRelation('# Alpha\nbody', 'related', 'Beta'));
    expect(r.content).toBe('---\nrelated:\n  - "[[Beta]]"\n---\n# Alpha\nbody');
    expect(r.line).toBe('related:\n  - "[[Beta]]"');
    expect(parseNote(r.content).relations.map((x) => `${x.name}→${x.target}`)).toEqual(['related→Beta']);
  });

  it('adds a missing key before the closing line', () => {
    const before = '---\ntitle: A\ntags: [x]\n---\nbody';
    const r = ok(addRelation(before, 'supports', 'Beta'));
    expect(r.content).toBe('---\ntitle: A\ntags: [x]\nsupports:\n  - "[[Beta]]"\n---\nbody');
    keepsLines(before, r.content);
  });

  it('appends to a block list after its last item', () => {
    const before = '---\nsupports:\n  - "[[A]]"\n  - "[[C]]"\nother: 1\n---\nbody';
    const r = ok(addRelation(before, 'supports', 'Beta'));
    expect(r.content).toBe('---\nsupports:\n  - "[[A]]"\n  - "[[C]]"\n  - "[[Beta]]"\nother: 1\n---\nbody');
    expect(r.line).toBe('  - "[[Beta]]"');
  });

  it('appends to an empty block key', () => {
    const r = ok(addRelation('---\nsupports:\n---\n', 'supports', 'Beta'));
    expect(r.content).toBe('---\nsupports:\n  - "[[Beta]]"\n---\n');
  });

  it('appends inside an inline list, including an empty one', () => {
    expect(ok(addRelation('---\nrelated: ["[[A]]"]\n---\n', 'related', 'B')).content).toBe('---\nrelated: ["[[A]]", "[[B]]"]\n---\n');
    const r = ok(addRelation('---\nrelated: []\n---\n', 'related', 'B'));
    expect(r.content).toBe('---\nrelated: ["[[B]]"]\n---\n');
    expect(r.line).toBe('related: ["[[B]]"]');
  });

  it('refuses a relationship that already exists (case-insensitive target)', () => {
    const r = addRelation('---\nrelated: [[beta]]\n---\n', 'related', 'Beta');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/already/);
  });

  it('refuses a scalar value and frontmatter it cannot read; never changes the text', () => {
    for (const content of ['---\nrelated: something\n---\n', '---\nrelated: [[A]]\n---\n', '---\n{ weird yaml }\n---\n']) {
      const r = addRelation(content, 'related', 'B');
      expect(r.ok, content).toBe(false);
    }
  });

  it('refuses an invalid name', () => {
    expect(addRelation('', 'tags', 'B').ok).toBe(false);
  });

  it('keeps CRLF line endings', () => {
    const r = ok(addRelation('---\r\ntitle: A\r\n---\r\nbody', 'related', 'B'));
    expect(r.content).toBe('---\r\ntitle: A\r\nrelated:\r\n  - "[[B]]"\r\n---\r\nbody');
    expect(ok(addRelation('a\r\nb', 'related', 'B')).content).toBe('---\r\nrelated:\r\n  - "[[B]]"\r\n---\r\na\r\nb');
  });
});
