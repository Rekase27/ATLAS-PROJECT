import { afterEach, describe, expect, it, vi } from 'vitest';
import { noteSections, renderNote, renderSection, splitSections } from '../../src/notes/markdown';
import { NoteIndex, distinctWords } from '../../src/notes/noteIndex';

const resolve = (t: string) => (t === 'Known' ? 'Known.md' : null);
/** Whitespace between tags differs when blocks are rendered apart; the elements and text must not. */
const norm = (html: string) => html.replace(/>\s+</g, '><').trim();
const bySections = (text: string) => noteSections(text).map((s) => renderSection(s, { resolve })).join('\n');

/** A note with every structure a split could break, repeated so that it is split many times. */
function tricky(repeat: number): string {
  let s = '---\ntags: [spec]\n---\n# Title\n\nIntro with [[Known]] and #tag.\n\n';
  for (let i = 0; i < repeat; i++) {
    s += `## Section ${i}\n\nParagraph ${i} with **bold**, \`code\`, [[Known#Part|alias]] and [[Missing]].\n\n`;
    s += '```md\n# not a heading inside code\n\n## still code\n```\n\n';
    s += '~~~~\n## code with tildes\n~~~\n## still inside: the closing fence must be as long\n~~~~\n\n';
    s += '<!-- a comment\n\n## not a heading in a comment\n-->\n\n';
    s += '| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- item\n  - nested\n\n1. one\n2. two\n\n> quote\n> more\n\n';
    s += `### Sub ${i}\n\nText${'.'.repeat(400)}\n\n`;
  }
  return s;
}

describe('rendering a long note in sections', () => {
  it('renders the same as the whole note at once', () => {
    const text = tricky(40);
    const sections = noteSections(text);
    expect(sections.length).toBeGreaterThan(5);
    expect(norm(bySections(text))).toBe(norm(renderNote(text, { resolve })));
  });

  it('never splits inside fenced code or an HTML comment', () => {
    const body = tricky(40).replace(/^---[\s\S]*?---\n/, '');
    const sections = splitSections(body, 100);
    expect(sections.length).toBeGreaterThan(40);
    for (const s of sections.slice(1)) expect(s).toMatch(/^#{2,3} (Section|Sub) \d+\n/);
    expect(norm(sections.map((s) => renderSection(s, { resolve })).join('\n'))).toBe(norm(renderNote(body, { resolve })));
  });

  it('keeps a note with reference definitions or footnotes in one piece', () => {
    const refs = `${tricky(20)}\nSee [the spec][s].\n\n[s]: https://example.com\n`;
    expect(noteSections(refs)).toHaveLength(1);
    const notes = `${tricky(20)}\nA claim.[^1]\n\n[^1]: The source.\n`;
    expect(noteSections(notes)).toHaveLength(1);
  });

  it('leaves short notes whole', () => {
    expect(noteSections('# A\n\ntext\n\n## B\n\nmore\n')).toHaveLength(1);
  });
});

describe('search entries of edited notes', () => {
  afterEach(() => vi.useRealTimers());

  it('are refreshed once edits pause, and at once before a search', () => {
    vi.useFakeTimers();
    const index = NoteIndex.fromEntries([{ path: 'Spec.md', content: '# Spec\n\nold words\n' }]);
    let updated = 0;
    index.onSearchUpdated = () => updated++;
    index.update('Spec.md', '# Spec\n\nfresh zebra\n');
    // Links, tags and headings are current at once.
    expect(index.get('Spec.md')!.content).toContain('zebra');
    // A search brings the entry up to date first.
    expect(index.query('zebra').map((h) => h.path)).toEqual(['Spec.md']);
    expect(index.query('old')).toEqual([]);
    index.update('Spec.md', '# Spec\n\nlater giraffe\n');
    vi.advanceTimersByTime(NoteIndex.SEARCH_DELAY_MS - 1);
    expect(updated).toBe(0);
    vi.advanceTimersByTime(1);
    expect(updated).toBe(1);
    expect(index.query('giraffe').map((h) => h.path)).toEqual(['Spec.md']);
  });

  it('do not bring back a removed note', () => {
    vi.useFakeTimers();
    const index = NoteIndex.fromEntries([{ path: 'A.md', content: 'alpha' }]);
    index.update('A.md', 'alpha beta');
    index.remove('A.md');
    vi.runAllTimers();
    expect(index.query('alpha')).toEqual([]);
  });

  it('count for unlinked mentions found in other notes', () => {
    vi.useFakeTimers();
    const index = NoteIndex.fromEntries([
      { path: 'Atlas.md', content: '# Atlas' },
      { path: 'B.md', content: 'nothing yet' },
    ]);
    index.update('B.md', 'I use Atlas daily');
    expect(index.unlinkedMentions('Atlas.md').map((m) => m.path)).toEqual(['B.md']);
  });
});

describe('very long notes in search', () => {
  it('are found by any of their words, with a snippet from the note', () => {
    const long = `# Spec\n\n${'runtime ownership evidence. '.repeat(3000)}The rare word quokka appears once.\n`;
    const index = NoteIndex.fromEntries([{ path: 'Spec.md', content: long }, { path: 'Other.md', content: 'runtime only' }]);
    expect(index.query('quokka').map((h) => h.path)).toEqual(['Spec.md']);
    expect(index.query('quokka')[0]!.snippet?.match).toBe('quokka');
    expect(index.query('runtime ownership').map((h) => h.path)).toEqual(['Spec.md']);
    expect(index.query('quok').map((h) => h.path)).toEqual(['Spec.md']); // prefix matching still works
  });

  it('distinctWords keeps each word once', () => {
    expect(distinctWords('The cat, the CAT; a dog-cat.')).toBe('The cat a dog');
  });
});

describe('a heading that repeats the title', () => {
  it('counts as the title even with an emoji in front', async () => {
    const { sameTitle } = await import('../../src/ui/Preview');
    expect(sameTitle('🧭 NEXUS — Master Project Handover', 'NEXUS — Master Project Handover')).toBe(true);
    expect(sameTitle('📘  Product  Requirements', 'product requirements')).toBe(true);
    expect(sameTitle('🇮🇩 Trip', 'Trip')).toBe(true);
    expect(sameTitle('Trip plan', 'Trip')).toBe(false);
    expect(sameTitle('2026 plan', 'plan')).toBe(false); // digits are not decoration
    expect(sameTitle('🧭', '')).toBe(false);
  });
});
