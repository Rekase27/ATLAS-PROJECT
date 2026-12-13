/**
 * Canvas documents follow the JSON Canvas 1.0 shape (nodes + edges) so files stay readable
 * by other tools. Unknown properties are preserved on load and written back unchanged.
 *
 * A canvas holds LAYOUT ONLY. Edges are visual connections; they never create links in notes.
 */
export type NodeType = 'file' | 'text' | 'group';

export interface CanvasNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  file?: string; // vault-relative note path (type 'file')
  text?: string; // Markdown text living only in the canvas (type 'text')
  label?: string; // group label
  color?: string;
  [extra: string]: unknown;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  label?: string;
  color?: string;
  [extra: string]: unknown;
}

export interface CanvasDoc {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  [extra: string]: unknown;
}

export const emptyCanvas = (): CanvasDoc => ({ nodes: [], edges: [] });

const TYPES: NodeType[] = ['file', 'text', 'group'];
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/**
 * Parses and validates a canvas file. Invalid nodes/edges are dropped from the in-memory
 * document and reported; the caller must not save over a file that had errors without asking.
 */
export function parseCanvas(text: string): { doc: CanvasDoc; errors: string[] } {
  const errors: string[] = [];
  if (text.trim() === '') return { doc: emptyCanvas(), errors };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { doc: emptyCanvas(), errors: [`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { doc: emptyCanvas(), errors: ['Canvas file is not a JSON object'] };
  const obj = raw as Record<string, unknown>;
  const ids = new Set<string>();
  const nodes: CanvasNode[] = [];
  for (const [i, n] of (Array.isArray(obj.nodes) ? obj.nodes : []).entries()) {
    const node = n as Record<string, unknown>;
    if (
      !node ||
      typeof node.id !== 'string' ||
      !TYPES.includes(node.type as NodeType) ||
      ![node.x, node.y, node.width, node.height].every(num) ||
      ids.has(node.id)
    ) {
      errors.push(`Node ${i + 1} is invalid and was ignored`);
      continue;
    }
    if (node.type === 'file' && typeof node.file !== 'string') {
      errors.push(`Note card ${node.id} has no file and was ignored`);
      continue;
    }
    ids.add(node.id);
    nodes.push(node as CanvasNode);
  }
  const edges: CanvasEdge[] = [];
  for (const [i, e] of (Array.isArray(obj.edges) ? obj.edges : []).entries()) {
    const edge = e as Record<string, unknown>;
    if (!edge || typeof edge.id !== 'string' || typeof edge.fromNode !== 'string' || typeof edge.toNode !== 'string') {
      errors.push(`Connection ${i + 1} is invalid and was ignored`);
      continue;
    }
    if (!ids.has(edge.fromNode) || !ids.has(edge.toNode)) {
      errors.push(`Connection ${edge.id} points to a missing card and was ignored`);
      continue;
    }
    edges.push(edge as CanvasEdge);
  }
  return { doc: { ...obj, nodes, edges }, errors };
}

export function serializeCanvas(doc: CanvasDoc): string {
  return JSON.stringify(doc, null, '\t') + '\n';
}

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function bounds(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

export function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/** Nodes fully inside a group (moved together with it). */
export function nodesInGroup(doc: CanvasDoc, group: CanvasNode): CanvasNode[] {
  return doc.nodes.filter((n) => n.id !== group.id && contains(group, n));
}

/** Removes nodes (and their connections). Never touches note files. */
export function removeNodes(doc: CanvasDoc, ids: Set<string>): CanvasDoc {
  return {
    ...doc,
    nodes: doc.nodes.filter((n) => !ids.has(n.id)),
    edges: doc.edges.filter((e) => !ids.has(e.id) && !ids.has(e.fromNode) && !ids.has(e.toNode)),
  };
}

/** Points every card that shows `from` at `to` (used when a note is renamed). */
export function retargetFile(doc: CanvasDoc, from: string, to: string): { doc: CanvasDoc; changed: number } {
  let changed = 0;
  const nodes = doc.nodes.map((n) => {
    if (n.type === 'file' && n.file === from) {
      changed++;
      return { ...n, file: to };
    }
    return n;
  });
  return { doc: { ...doc, nodes }, changed };
}
