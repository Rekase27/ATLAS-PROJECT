import type { NoteIndex } from '../notes/noteIndex';
import { noteTitle } from '../vault/tree';

/**
 * The knowledge graph is a disposable view derived from the NoteIndex. It never writes anything.
 * Unresolved targets and self-links are not drawn.
 */
export type EdgeKind = 'link' | 'embed' | 'relation' | 'tag';

export interface GraphNode {
  id: string; // note path, or `tag:<name>`
  kind: 'note' | 'tag';
  label: string;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: EdgeKind;
  name?: string; // relationship name (kind 'relation')
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphFilter {
  links: boolean;
  embeds: boolean;
  relations: boolean;
  tags: boolean;
  orphans: boolean; // show notes without connections
  search: string;
}

export const DEFAULT_FILTER: GraphFilter = { links: true, embeds: true, relations: true, tags: false, orphans: true, search: '' };

export const TAG_PREFIX = 'tag:';

function withDegrees(nodes: GraphNode[], edges: GraphEdge[]): GraphData {
  const deg = new Map<string, number>();
  for (const e of edges) {
    deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
    deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
  }
  return { nodes: nodes.map((n) => ({ ...n, degree: deg.get(n.id) ?? 0 })), edges };
}

export function buildGraph(index: NoteIndex, filter: GraphFilter): GraphData {
  const resolver = index.resolver;
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const add = (e: GraphEdge) => {
    if (e.source === e.target) return;
    const key = `${e.source}\u0000${e.target}\u0000${e.kind}\u0000${e.name ?? ''}`;
    if (!edges.has(key)) edges.set(key, e);
  };

  for (const path of index.paths) {
    nodes.set(path, { id: path, kind: 'note', label: noteTitle(path), degree: 0 });
    const n = index.get(path)!;
    for (const l of n.parsed.links) {
      if (l.embed ? !filter.embeds : !filter.links) continue;
      const to = l.target ? resolver.resolve(l.target) : null;
      if (to) add({ source: path, target: to, kind: l.embed ? 'embed' : 'link' });
    }
    if (filter.relations) {
      for (const r of n.parsed.relations) {
        const to = resolver.resolve(r.target);
        if (to) add({ source: path, target: to, kind: 'relation', name: r.name });
      }
    }
    if (filter.tags) {
      for (const t of n.parsed.tags) {
        const id = TAG_PREFIX + t;
        if (!nodes.has(id)) nodes.set(id, { id, kind: 'tag', label: `#${t}`, degree: 0 });
        add({ source: path, target: id, kind: 'tag' });
      }
    }
  }

  let keep = [...nodes.values()];
  let kept = [...edges.values()];
  const q = filter.search.trim().toLowerCase();
  if (q) {
    keep = keep.filter((n) => n.label.toLowerCase().includes(q));
    const ids = new Set(keep.map((n) => n.id));
    kept = kept.filter((e) => ids.has(e.source) && ids.has(e.target));
  }
  let g = withDegrees(keep, kept);
  // Tags exist only through their notes: a tag with no remaining edge is never shown.
  g = { ...g, nodes: g.nodes.filter((n) => n.kind === 'note' || n.degree > 0) };
  if (!filter.orphans) g = { ...g, nodes: g.nodes.filter((n) => n.degree > 0) };
  return g;
}

/** Nodes within `depth` steps of `center` (edges followed in either direction), with the edges among them. */
export function localGraph(data: GraphData, center: string, depth: 1 | 2): GraphData {
  if (!data.nodes.some((n) => n.id === center)) return { nodes: [], edges: [] };
  const adj = new Map<string, string[]>();
  for (const e of data.edges) {
    adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    adj.set(e.target, [...(adj.get(e.target) ?? []), e.source]);
  }
  const seen = new Set([center]);
  let frontier = [center];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) for (const m of adj.get(id) ?? []) if (!seen.has(m)) (seen.add(m), next.push(m));
    frontier = next;
  }
  const edges = data.edges.filter((e) => seen.has(e.source) && seen.has(e.target));
  return withDegrees(
    data.nodes.filter((n) => seen.has(n.id)),
    edges,
  );
}
