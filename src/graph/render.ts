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
  /** While a finger or the mouse is moving the view: skip the costly details (dashes, most labels) of a crowded view. */
  moving?: boolean;
}

/** Above this many dots on screen, only the selection, its neighbours and the best-connected dots get labels. */
export const LABEL_LIMIT = 150;
const BUSY_LABELS = 40;
/** Lines or dots per path: long enough to save calls, short enough that one path never gets huge. */
const CHUNK = 256;

/**
 * Draws the graph. Built for big vaults: everything off screen is skipped, and lines and dots that look alike are
 * drawn as one path (one stroke or fill call per style instead of one per item), which is what keeps panning smooth.
 */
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
  const quick = !!a.moving && a.edges.length > LABEL_LIMIT;
  // The visible part of the world, with room for the largest dot and its label.
  const pad = 40 * px + 30;
  const x0 = -view.x / view.zoom - pad;
  const y0 = -view.y / view.zoom - pad;
  const x1 = (a.width - view.x) / view.zoom + pad;
  const y1 = (a.height - view.y) / view.zoom + pad;

  type Batch = { alpha: number; color: string; width: number; dash: number[]; segs: number[] };
  const lines = new Map<string, Batch>();
  for (const e of a.edges) {
    const s = a.pos.get(e.source);
    const t = a.pos.get(e.target);
    if (!s || !t) continue;
    if ((s.x < x0 && t.x < x0) || (s.x > x1 && t.x > x1) || (s.y < y0 && t.y < y0) || (s.y > y1 && t.y > y1)) continue;
    const faded = dim(e.source) || dim(e.target);
    const color = e.kind === 'relation' ? relationColor(e.name ?? '', a.relationNames, palette) : e.kind === 'tag' ? palette.border : palette.muted;
    const key = `${faded ? 1 : 0}|${e.kind}|${color}`;
    let b = lines.get(key);
    if (!b) {
      b = { alpha: faded ? 0.15 : 0.8, color, width: (e.kind === 'relation' ? 2 : 1) * px, dash: quick ? [] : e.kind === 'embed' ? [6 * px, 4 * px] : e.kind === 'tag' ? [2 * px, 3 * px] : [], segs: [] };
      lines.set(key, b);
    }
    b.segs.push(s.x, s.y, t.x, t.y);
  }
  for (const b of lines.values()) {
    ctx.globalAlpha = b.alpha;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = b.width;
    ctx.setLineDash(b.dash);
    for (let i = 0; i < b.segs.length; i += 4) {
      if (i % (CHUNK * 4) === 0) {
        if (i) ctx.stroke();
        ctx.beginPath();
      }
      ctx.moveTo(b.segs[i]!, b.segs[i + 1]!);
      ctx.lineTo(b.segs[i + 2]!, b.segs[i + 3]!);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Dots: one fill per colour and fade; outlines (tags, the selection) after them.
  type Dot = { n: GraphNode; x: number; y: number; r: number };
  const visible: Dot[] = [];
  for (const n of a.nodes) {
    const p = a.pos.get(n.id);
    if (!p || p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
    visible.push({ n, x: p.x, y: p.y, r: nodeRadius(n.degree) });
  }
  const fills = new Map<string, { alpha: number; color: string; dots: Dot[] }>();
  const outlined: Dot[] = [];
  for (const d of visible) {
    const alpha = dim(d.n.id) ? 0.2 : 1;
    const color = d.n.id === selected ? palette.accent : d.n.kind === 'tag' ? palette.surface : palette.fg;
    const key = `${alpha}|${color}`;
    let f = fills.get(key);
    if (!f) {
      f = { alpha, color, dots: [] };
      fills.set(key, f);
    }
    f.dots.push(d);
    if (d.n.kind === 'tag' || d.n.id === selected) outlined.push(d);
  }
  for (const f of fills.values()) {
    ctx.globalAlpha = f.alpha;
    ctx.fillStyle = f.color;
    f.dots.forEach((d, i) => {
      if (i % CHUNK === 0) {
        if (i) ctx.fill();
        ctx.beginPath();
      }
      ctx.moveTo(d.x + d.r, d.y);
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    });
    ctx.fill();
  }
  ctx.lineWidth = 2 * px;
  for (const d of outlined) {
    ctx.globalAlpha = dim(d.n.id) ? 0.2 : 1;
    ctx.strokeStyle = d.n.id === selected ? palette.accent : palette.muted;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Labels are the slowest part to draw, so a crowded view labels only what matters.
  let labelled: Dot[];
  if (quick || view.zoom < 0.6) labelled = visible.filter((d) => near.has(d.n.id));
  else if (visible.length <= LABEL_LIMIT) labelled = visible;
  else {
    const busiest = new Set(
      [...visible]
        .sort((p, q) => q.n.degree - p.n.degree)
        .slice(0, BUSY_LABELS)
        .map((d) => d.n.id),
    );
    labelled = visible.filter((d) => near.has(d.n.id) || busiest.has(d.n.id));
  }
  ctx.font = `${12 * px}px -apple-system, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const d of labelled) {
    ctx.globalAlpha = dim(d.n.id) ? 0.2 : 1;
    ctx.fillStyle = d.n.kind === 'tag' ? palette.muted : palette.fg;
    ctx.fillText(d.n.label, d.x, d.y + d.r + 3 * px);
  }
  ctx.globalAlpha = 1;
}
