import type { Viewport } from '../canvas/geometry';
import type { GraphEdge, GraphNode } from './model';

export type Positions = Map<string, { x: number; y: number }>;

/** World-unit radius of a node dot. */
export const nodeRadius = (degree: number) => 4 + 2 * Math.sqrt(degree);

/** Smallest screen radius that still counts as a hit, for fingers (44 pt target ≈ 22 px radius). */
const TOUCH_RADIUS = 22;

export function hitTest(pos: Positions, nodes: GraphNode[], view: Viewport, sx: number, sy: number): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const n of nodes) {
    const p = pos.get(n.id);
    if (!p) continue;
    const d = Math.hypot(p.x * view.zoom + view.x - sx, p.y * view.zoom + view.y - sy);
    if (d <= Math.max(TOUCH_RADIUS, nodeRadius(n.degree) * view.zoom) && d < bestD) {
      best = n.id;
      bestD = d;
    }
  }
  return best;
}

export interface Palette {
  fg: string;
  muted: string;
  border: string;
  accent: string;
  surface: string;
  relations: string[]; // cycled by relationship name
}

/** Stable colour per relationship name. */
export function relationColor(name: string, names: string[], palette: Palette): string {
  const i = names.indexOf(name);
  return palette.relations[(i < 0 ? 0 : i) % palette.relations.length]!;
}

export interface DrawArgs {
  nodes: GraphNode[];
  edges: GraphEdge[];
  pos: Positions;
  view: Viewport;
  width: number; // CSS pixels
  height: number;
  dpr: number;
  selected: string | null;
  palette: Palette;
  relationNames: string[];
}

export function draw(ctx: CanvasRenderingContext2D, a: DrawArgs): void {
  const { view, palette } = a;
  ctx.setTransform(a.dpr, 0, 0, a.dpr, 0, 0);
  ctx.clearRect(0, 0, a.width, a.height);
  ctx.setTransform(a.dpr * view.zoom, 0, 0, a.dpr * view.zoom, a.dpr * view.x, a.dpr * view.y);

  // A selection that is filtered out of view highlights nothing.
  const selected = a.selected && a.nodes.some((n) => n.id === a.selected) ? a.selected : null;
  const near = new Set<string>();
  if (selected) {
    near.add(selected);
    for (const e of a.edges) {
      if (e.source === selected) near.add(e.target);
      if (e.target === selected) near.add(e.source);
    }
  }
  const dim = (id: string) => selected !== null && !near.has(id);

  const px = 1 / view.zoom; // one screen pixel in world units
  for (const e of a.edges) {
    const s = a.pos.get(e.source);
    const t = a.pos.get(e.target);
    if (!s || !t) continue;
    const faded = dim(e.source) || dim(e.target);
    ctx.globalAlpha = faded ? 0.15 : 0.8;
    ctx.strokeStyle = e.kind === 'relation' ? relationColor(e.name ?? '', a.relationNames, palette) : e.kind === 'tag' ? palette.border : palette.muted;
    ctx.lineWidth = (e.kind === 'relation' ? 2 : 1) * px;
    ctx.setLineDash(e.kind === 'embed' ? [6 * px, 4 * px] : e.kind === 'tag' ? [2 * px, 3 * px] : []);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(t.x, t.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const showAllLabels = view.zoom >= 0.6;
  ctx.font = `${12 * px}px -apple-system, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const n of a.nodes) {
    const p = a.pos.get(n.id);
    if (!p) continue;
    const r = nodeRadius(n.degree);
    ctx.globalAlpha = dim(n.id) ? 0.2 : 1;
    ctx.fillStyle = n.id === selected ? palette.accent : n.kind === 'tag' ? palette.surface : palette.fg;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    if (n.kind === 'tag' || n.id === selected) {
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = n.id === selected ? palette.accent : palette.muted;
      ctx.stroke();
    }
    if (showAllLabels || near.has(n.id)) {
      ctx.fillStyle = n.kind === 'tag' ? palette.muted : palette.fg;
      ctx.fillText(n.label, p.x, p.y + r + 3 * px);
    }
  }
  ctx.globalAlpha = 1;
}
