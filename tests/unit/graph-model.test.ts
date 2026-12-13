import { describe, expect, it } from 'vitest';
import { buildGraph, DEFAULT_FILTER, localGraph, type GraphData } from '../../src/graph/model';
import { NoteIndex } from '../../src/notes/noteIndex';

const idx = () =>
  NoteIndex.fromEntries([
    { path: 'A.md', content: '[[B]] [[B]] [[A]] [[Nope]] #x' },
    { path: 'B.md', content: '![[C]] #x' },
    { path: 'C.md', content: '---\nsupports: [[A]]\nrefutes: [[Ghost]]\n---\n' },
    { path: 'D.md', content: 'alone' },
  ]);

const edges = (g: GraphData) => g.edges.map((e) => `${e.source}>${e.target}:${e.kind}${e.name ? `(${e.name})` : ''}`).sort();
const ids = (g: GraphData) => g.nodes.map((n) => n.id).sort();

describe('buildGraph', () => {
  it('builds link, embed and relation edges; dedupes; drops self-links and unresolved targets', () => {
    const g = buildGraph(idx(), DEFAULT_FILTER);
    expect(edges(g)).toEqual(['A.md>B.md:link', 'B.md>C.md:embed', 'C.md>A.md:relation(supports)']);
    expect(ids(g)).toEqual(['A.md', 'B.md', 'C.md', 'D.md']);
    expect(g.nodes.find((n) => n.id === 'A.md')).toMatchObject({ kind: 'note', label: 'A', degree: 2 });
    expect(g.nodes.find((n) => n.id === 'D.md')!.degree).toBe(0);
  });

  it('filters edge kinds, orphans and tags', () => {
    expect(edges(buildGraph(idx(), { ...DEFAULT_FILTER, embeds: false, relations: false }))).toEqual(['A.md>B.md:link']);
    expect(ids(buildGraph(idx(), { ...DEFAULT_FILTER, orphans: false }))).toEqual(['A.md', 'B.md', 'C.md']);
    const withTags = buildGraph(idx(), { ...DEFAULT_FILTER, tags: true });
    expect(ids(withTags)).toContain('tag:x');
    expect(edges(withTags)).toEqual(expect.arrayContaining(['A.md>tag:x:tag', 'B.md>tag:x:tag']));
    expect(withTags.nodes.find((n) => n.id === 'tag:x')).toMatchObject({ kind: 'tag', label: '#x', degree: 2 });
  });

  it('search keeps matching notes (case-insensitive title) and the edges among them', () => {
    const g = buildGraph(idx(), { ...DEFAULT_FILTER, search: 'b' });
    expect(ids(g)).toEqual(['B.md']);
    expect(g.edges).toEqual([]);
  });

  it('an empty vault gives an empty graph', () => {
    expect(buildGraph(NoteIndex.fromEntries([]), DEFAULT_FILTER)).toEqual({ nodes: [], edges: [] });
  });
});

describe('localGraph', () => {
  const chain = NoteIndex.fromEntries([
    { path: 'A.md', content: '[[B]]' },
    { path: 'B.md', content: '[[C]]' },
    { path: 'C.md', content: '[[D]]' },
    { path: 'D.md', content: '' },
    { path: 'E.md', content: '' },
  ]);
  it('depth 1 and 2 around the centre, edges in either direction', () => {
    const g = buildGraph(chain, DEFAULT_FILTER);
    expect(ids(localGraph(g, 'B.md', 1))).toEqual(['A.md', 'B.md', 'C.md']);
    expect(ids(localGraph(g, 'B.md', 2))).toEqual(['A.md', 'B.md', 'C.md', 'D.md']);
    expect(edges(localGraph(g, 'B.md', 1))).toEqual(['A.md>B.md:link', 'B.md>C.md:link']);
  });
  it('an unknown centre gives an empty graph', () => {
    expect(localGraph(buildGraph(chain, DEFAULT_FILTER), 'Zed.md', 1)).toEqual({ nodes: [], edges: [] });
  });
});
