import { describe, expect, it } from 'vitest';
import { EMBED_CHARS, renderNote, sectionUnder } from '../../src/notes/markdown';

const notes: Record<string, string> = {
  'Recipe.md': '---\ntags: food\n---\n# Recipe\n\nMix **flour**.\n\n## Steps\n\n1. Bake\n\n## Notes\n\nEnjoy.\n',
  'Loop.md': 'Loop says hi.\n\n![[Loop]]\n',
  'A.md': 'A here.\n\n![[B]]\n',
  'B.md': 'B here.\n\n![[A]]\n',
};
const resolve = (t: string) => (notes[`${t.split('#')[0]}.md`] ? `${t.split('#')[0]}.md` : null);
const noteText = (p: string) => notes[p] ?? null;
const render = (text: string, stack: string[] = []) => renderNote(text, { resolve, noteText, embedStack: stack });

describe('note embeds', () => {
  it('an embed on its own line shows the note (without its frontmatter), with a link to it', () => {
    const html = render('Before\n\n![[Recipe]]\n\nAfter');
    expect(html).toContain('class="note-embed"');
    expect(html).toContain('<strong>flour</strong>');
    expect(html).not.toContain('tags: food');
    expect(html).toMatch(/note-embed-head"><a class="wikilink" href="#" data-target="Recipe.md" data-path="Recipe.md">Recipe<\/a>/);
    expect(html).toContain('<p>After</p>');
  });
  it('an embed inside a sentence stays a link', () => {
    const html = render('See ![[Recipe]] for more.');
    expect(html).not.toContain('note-embed');
    expect(html).toContain('class="wikilink embed"');
  });
  it('![[Note#Heading]] shows only that section', () => {
    const html = render('![[Recipe#Steps]]');
    expect(html).toContain('<li>Bake</li>');
    expect(html).not.toContain('Enjoy');
    expect(html).not.toContain('flour');
    expect(render('![[Recipe#Missing]]')).toContain('No heading “Missing” in this note.');
  });
  it('a note that embeds itself, or two notes that embed each other, stop instead of repeating forever', () => {
    const self = render(notes['Loop.md']!, ['Loop.md']);
    expect(self).toContain('already shown above');
    const ab = render(notes['A.md']!, ['A.md']);
    expect(ab).toContain('B here.');
    expect(ab).toContain('already shown above');
  });
  it('missing notes and renders without note text keep the link', () => {
    expect(render('![[Nowhere]]')).toContain('wikilink unresolved embed');
    expect(renderNote('![[Recipe]]', { resolve })).not.toContain('note-embed');
  });
  it('a very long note is cut, with a link to read the rest', () => {
    notes['Long.md'] = Array.from({ length: 3000 }, (_, i) => `Line ${i} with some words.`).join('\n\n');
    const html = render('![[Long]]');
    expect(html).toContain('Open the note to read the rest');
    expect(html.length).toBeLessThan(EMBED_CHARS * 2);
  });
  it('sectionUnder ignores headings inside code and stops at the same level', () => {
    const body = '# Top\n\n## A\n\n```\n## Not a heading\n```\n\ntext\n\n### Sub\n\nx\n\n## B\n\ny';
    expect(sectionUnder(body, 'a')).toBe('## A\n\n```\n## Not a heading\n```\n\ntext\n\n### Sub\n\nx\n');
    expect(sectionUnder(body, 'not a heading')).toBeNull();
  });
});
