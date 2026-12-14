import { describe, expect, it } from 'vitest';
import { buildMessage, countWords, LONG_MESSAGE_WORDS, STARTERS } from '../../src/ai/bundle';
import { linkedCandidates } from '../../src/ai/context';
import { NoteIndex } from '../../src/notes/noteIndex';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';

const INTRO = 'Use only the notes below. They are from my notes app, ATLAS. Each note starts with a "=== Note:" line.';
const FORMAT_R = 'Reply with the complete revised note inside one ```markdown code block, and put any comments outside that block.';

describe('buildMessage', () => {
  it('builds the exact message', () => {
    const notes = [
      { path: 'A.md', content: 'a' },
      { path: 'P/B.md', content: 'b' },
    ];
    expect(buildMessage('  Summarize.  ', notes, false)).toBe(`Summarize.\n\n${INTRO}\n\n=== Note: A.md ===\na\n\n=== Note: P/B.md ===\nb`);
  });
  it('adds the format R line after the intro when rewriting', () => {
    const m = buildMessage('Improve.', [{ path: 'A.md', content: 'a' }], true);
    expect(m).toBe(`Improve.\n\n${INTRO}\n${FORMAT_R}\n\n=== Note: A.md ===\na`);
  });
});

describe('countWords and starters', () => {
  it('counts whitespace-separated words', () => {
    expect(countWords(' one  two\nthree ')).toBe(3);
    expect(countWords('')).toBe(0);
    expect(LONG_MESSAGE_WORDS).toBe(60_000);
  });
  it('has the four starters in order, only improve rewrites', () => {
    expect(STARTERS.map((s) => s.id)).toEqual(['summarize', 'ask', 'connections', 'improve']);
    expect(STARTERS.filter((s) => s.rewrite).map((s) => s.id)).toEqual(['improve']);
    expect(STARTERS[0]!.text).toBe('Summarize these notes.');
    expect(STARTERS[1]!.text).toBe('');
  });
});

describe('linkedCandidates', () => {
  async function index() {
    const vault = new Vault(new MemoryStorage());
    await vault.create('A.md', 'see [[B]] and [[Missing]]');
    await vault.create('B.md', 'bee');
    await vault.create('C.md', 'back to [[A]]');
    await vault.create('D.md', '---\nparent: "[[A]]"\n---\nchild');
    await vault.create('E.md', 'unrelated');
    return NoteIndex.build(vault);
  }
  it('lists links, backlinks and relationships of every selected note', async () => {
    const idx = await index();
    expect(linkedCandidates(idx, ['A.md'])).toEqual(['B.md', 'C.md', 'D.md']);
    expect(linkedCandidates(idx, ['A.md', 'B.md'])).toEqual(['C.md', 'D.md']);
    expect(linkedCandidates(idx, ['D.md'])).toEqual(['A.md']);
    expect(linkedCandidates(idx, [])).toEqual([]);
  });
});
