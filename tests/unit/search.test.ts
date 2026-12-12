import { describe, expect, it } from 'vitest';
import { NoteIndex } from '../../src/notes/noteIndex';
import { fuzzyScore } from '../../src/search/fuzzy';
import { findMentions, makeSnippet, searchableText } from '../../src/search/text';

describe('searchableText', () => {
  it('drops frontmatter and markdown punctuation, keeps link aliases', () => {
    expect(searchableText('---\nsecret: x\n---\n# Title\n**bold** [[Target|alias]] [[Other#h]] #tag')).toBe('Title bold alias Other #tag');
  });
});

describe('makeSnippet', () => {
  it('returns text around the first match, case-insensitive', () => {
    const s = makeSnippet('a'.repeat(100) + ' Needle here ' + 'b'.repeat(100), ['needle'], 10);
    expect(s).toEqual({ before: '…aaaaaaaaa ', match: 'Needle', after: ' here bbbb…' });
  });
  it('null when nothing matches', () => expect(makeSnippet('abc', ['zzz'])).toBeNull());
});

describe('findMentions', () => {
  it('whole-word, case-insensitive, outside code, links and frontmatter', () => {
    const t = '---\ntitle: Atlas\n---\nAtlas and atlas. Atlases no. [[Atlas]] `Atlas` my-atlas ok';
    expect(findMentions(t, 'Atlas')).toHaveLength(3); // "Atlas", "atlas", "my-atlas" (hyphen is a boundary)
  });
  it('handles regex characters and non-Latin titles', () => {
    expect(findMentions('About C++ today', 'C++')).toHaveLength(1);
    expect(findMentions('Notizen über Ökologie.', 'Ökologie')).toHaveLength(1);
    expect(findMentions('x', 'a')).toEqual([]); // too short
  });
});

describe('fuzzyScore', () => {
  it('matches subsequences and ranks prefix/word-start/consecutive higher', () => {
    expect(fuzzyScore('atr', 'ATLAS roadmap')).not.toBeNull();
    expect(fuzzyScore('xyz', 'ATLAS roadmap')).toBeNull();
    const prefix = fuzzyScore('road', 'Roadmap')!.score;
    const middle = fuzzyScore('road', 'ATLAS roadmap')!.score;
    const scattered = fuzzyScore('road', 'Reading on a desk')!.score;
    expect(prefix).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(scattered);
  });
});

describe('NoteIndex search', () => {
  const idx = NoteIndex.fromEntries([
    { path: 'Projects/Atlas roadmap.md', content: '# Atlas roadmap\nPlan the canvas and graph. #planning' },
    { path: 'Reading/Systems.md', content: 'Thinking in systems: stocks and flows. Mentions Atlas roadmap once.' },
    { path: 'Inbox.md', content: '---\nsecret: hidden-word\n---\nGroceries' },
  ]);

  it('ranks title matches first, supports prefix and fuzzy', () => {
    expect(idx.query('roadmap').map((h) => h.path)[0]).toBe('Projects/Atlas roadmap.md');
    expect(idx.query('syst').map((h) => h.path)).toEqual(['Reading/Systems.md']);
    expect(idx.query('canvaz').map((h) => h.path)).toEqual(['Projects/Atlas roadmap.md']); // one-letter typo
    expect(idx.query('planning').map((h) => h.path)).toEqual(['Projects/Atlas roadmap.md']);
  });
  it('requires all terms and returns snippets', () => {
    const hits = idx.query('stocks flows');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.snippet?.match.toLowerCase()).toBe('stocks');
    expect(idx.query('stocks groceries')).toEqual([]);
  });
  it('does not index frontmatter values', () => expect(idx.query('hidden-word')).toEqual([]));
  it('stays in sync on update and remove', () => {
    idx.update('Inbox.md', 'Buy oranges');
    expect(idx.query('oranges').map((h) => h.path)).toEqual(['Inbox.md']);
    expect(idx.query('groceries')).toEqual([]);
    idx.remove('Inbox.md');
    expect(idx.query('oranges')).toEqual([]);
  });
  it('finds mentions of titles with symbols or no letters', () => {
    const i2 = NoteIndex.fromEntries([
      { path: 'C++.md', content: '' },
      { path: '???.md', content: '' },
      { path: 'x.md', content: 'I like C++ and ??? a lot' },
    ]);
    expect(i2.unlinkedMentions('C++.md').map((m) => m.path)).toEqual(['x.md']);
    expect(i2.unlinkedMentions('???.md').map((m) => m.path)).toEqual(['x.md']);
  });
  it('lists unlinked mentions, excluding notes that already link', () => {
    expect(idx.unlinkedMentions('Projects/Atlas roadmap.md').map((m) => m.path)).toEqual(['Reading/Systems.md']);
    idx.update('Reading/Systems.md', 'Linked: [[Atlas roadmap]]. Also Atlas roadmap in text.');
    expect(idx.unlinkedMentions('Projects/Atlas roadmap.md')).toEqual([]);
  });
});
