import { describe, expect, it } from 'vitest';
import { parseFrontmatter, splitFrontmatter } from '../../src/notes/frontmatter';
import { extractLinks, extractTags, maskCode, parseNote, renderNote, rewriteLinks } from '../../src/notes/markdown';

describe('frontmatter', () => {
  it('splits and parses the supported subset', () => {
    const text = '---\ntitle: "Hello"\ntags: [a, b]\naliases:\n  - One\n  - Two\nbad line\n---\n# Body\n';
    const s = splitFrontmatter(text);
    expect(s.body).toBe('# Body\n');
    const fm = parseFrontmatter(s.raw);
    expect(fm.data).toEqual({ title: 'Hello', tags: ['a', 'b'], aliases: ['One', 'Two'] });
    expect(fm.errors).toEqual(['Line 7: not understood: bad line']);
  });
  it('treats unclosed or non-leading blocks as body', () => {
    expect(splitFrontmatter('---\na: b\nno close').raw).toBeNull();
    expect(splitFrontmatter('text\n---\na: b\n---\n').raw).toBeNull();
  });
});

describe('maskCode', () => {
  it('blanks fenced and inline code, keeps offsets', () => {
    const t = 'a `[[x]]` b\n```\n[[y]]\n```\n[[z]]';
    const m = maskCode(t);
    expect(m.length).toBe(t.length);
    expect(extractLinks(t).map((l) => l.target)).toEqual(['z']);
  });
  it('unclosed fence masks to end', () => {
    expect(extractLinks('[[a]]\n~~~\n[[b]]').map((l) => l.target)).toEqual(['a']);
  });
});

describe('wikilinks', () => {
  it('parses heading, alias and embeds', () => {
    const links = extractLinks('See [[Note#Part|shown]] and ![[img.png]] and [[Folder/Other]]');
    expect(links.map(({ target, heading, alias, embed }) => ({ target, heading, alias, embed }))).toEqual([
      { target: 'Note', heading: 'Part', alias: 'shown', embed: false },
      { target: 'img.png', heading: null, alias: null, embed: true },
      { target: 'Folder/Other', heading: null, alias: null, embed: false },
    ]);
  });
});

describe('tags', () => {
  it('finds tags but not headings, numbers, anchors, URLs or code', () => {
    const t = '# Heading\n#idea and #project/atlas, #2024 (#x) `#code` http://a.com/#frag [[N#h]]\n#done';
    expect(extractTags(t).map((x) => x.name)).toEqual(['idea', 'project/atlas', 'done']);
  });
  it('parseNote merges frontmatter tags, lower-cased and unique', () => {
    const p = parseNote('---\ntags: [Idea, extra]\n---\nBody #idea [[A]] ## not heading\n## Real heading\n');
    expect(p.tags).toEqual(['extra', 'idea']);
    expect(p.links.map((l) => l.target)).toEqual(['A']);
    expect(p.headings).toEqual([{ level: 2, text: 'Real heading' }]);
  });
});

describe('renderNote', () => {
  const resolve = (t: string) => (t === 'Known' ? 'Folder/Known.md' : null);
  it('renders markdown with GFM and hides frontmatter', () => {
    const html = renderNote('---\na: b\n---\n# T\n\n- [ ] task\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', { resolve });
    expect(html).toContain('<h1>T</h1>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<table>');
    expect(html).not.toContain('a: b');
  });
  it('renders resolved and unresolved wikilinks and tags as data-attribute links', () => {
    const html = renderNote('[[Known|K]] [[Missing]] #tag', { resolve });
    expect(html).toContain('<a class="wikilink" href="#" data-target="Known" data-path="Folder/Known.md">K</a>');
    expect(html).toContain('<a class="wikilink unresolved" href="#" data-target="Missing">Missing</a>');
    expect(html).toContain('<a class="tag" href="#" data-tag="tag">#tag</a>');
  });
  it('escapes raw HTML and drops javascript: URLs', () => {
    const html = renderNote('<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)>', { resolve });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
  });
  it('escapes link text and attributes', () => {
    const html = renderNote('[[a"><b>x|<i>y</i>]]', { resolve });
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>');
    expect(html).toContain('data-target="a&quot;&gt;&lt;b&gt;x"');
  });
  it('does not touch wikilinks inside code', () => {
    expect(renderNote('`[[Known]]`', { resolve })).toContain('<code>[[Known]]</code>');
  });
  it('neutralizes placeholder characters present in user content', () => {
    expect(renderNote('a0b [[Known]]', { resolve })).toContain('a�0�b');
  });
});

describe('rewriteLinks', () => {
  it('rewrites matching targets, keeps heading/alias/embed, skips code; frontmatter relationships are rewritten too', () => {
    const t = '---\nx: "[[Old]]"\n---\n[[Old]] [[Old#H|al]] ![[Old]] `[[Old]]` [[Other]]';
    const r = rewriteLinks(t, (l) => (l.target === 'Old' ? 'New' : null));
    expect(r.changed).toBe(4);
    expect(r.text).toBe('---\nx: "[[New]]"\n---\n[[New]] [[New#H|al]] ![[New]] `[[Old]]` [[Other]]');
  });
});

describe('renderNote safety (Milestone 10)', () => {
  const r = (t: string) => renderNote(t, { resolve: () => null });
  it('keeps links and tags inside alt text and titles as plain text, so they cannot close the attribute', () => {
    expect(r('![[[a]]](x.png)')).toBe('<p><img class="note-img" data-vault-ref="x.png" alt="a" /></p>');
    const html = r('[x](https://e.com "[[a]] #tag")');
    expect(html).toContain('title="a #tag"');
    expect(html).not.toContain('<a class="wikilink');
  });
  it('escapes raw HTML and drops unsafe URLs', () => {
    expect(r('<script>alert(1)</script>')).not.toContain('<script');
    expect(r('<img src=x onerror=alert(1)>')).not.toContain('<img');
    expect(r('[x](javascript:alert(1))')).toContain('href=""');
    expect(r('![x](data:image/svg+xml,abc)')).toContain('src=""');
  });
  it('escapes quotes in link targets', () => {
    const html = r('[[a" onmouseover="x]]');
    expect(html).not.toMatch(/\sonmouseover="/); // only the escaped form (&quot;) may appear, inside data-target
    expect(html).toContain('data-target="a&quot; onmouseover=&quot;x"');
  });
});

describe('frontmatter typed with iPad Smart Punctuation', () => {
  it('reads curly-quoted values like straight-quoted ones', () => {
    const { data } = parseFrontmatter('related: \u201c[[Roadmap]]\u201d\ntags: [\u2018atlas\u2019, \u201cipad\u201d]');
    expect(data.related).toBe('[[Roadmap]]');
    expect(data.tags).toEqual(['atlas', 'ipad']);
  });
});
