import type { CanvasNode } from './model';

export const GRID = 20;
export const snap = (v: number, grid = GRID) => Math.round(v / grid) * grid;

/** Reading order: top-to-bottom, then left-to-right (rows within half a card height). */
export function readingOrder(nodes: CanvasNode[]): CanvasNode[] {
  return [...nodes].sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.height, b.height) / 2 ? a.y - b.y : a.x - b.x));
}

type Positions = Map<string, { x: number; y: number }>;

/** Arranges cards in a grid of uniform cells starting at the selection's top-left corner. */
export function arrangeGrid(nodes: CanvasNode[], gap = 40, columns?: number): Positions {
  const out: Positions = new Map();
  if (!nodes.length) return out;
  const ordered = readingOrder(nodes);
  const cols = columns ?? Math.ceil(Math.sqrt(ordered.length));
  const cellW = Math.max(...ordered.map((n) => n.width));
  const cellH = Math.max(...ordered.map((n) => n.height));
  const x0 = Math.min(...ordered.map((n) => n.x));
  const y0 = Math.min(...ordered.map((n) => n.y));
  ordered.forEach((n, i) => {
    out.set(n.id, { x: snap(x0 + (i % cols) * (cellW + gap)), y: snap(y0 + Math.floor(i / cols) * (cellH + gap)) });
  });
  return out;
}

/** Stacks cards in one column (or one row), keeping each card's size. */
export function arrangeStack(nodes: CanvasNode[], direction: 'column' | 'row', gap = 40): Positions {
  const out: Positions = new Map();
  if (!nodes.length) return out;
  const ordered = readingOrder(nodes);
  let x = Math.min(...ordered.map((n) => n.x));
  let y = Math.min(...ordered.map((n) => n.y));
  for (const n of ordered) {
    out.set(n.id, { x: snap(x), y: snap(y) });
    if (direction === 'column') y += n.height + gap;
    else x += n.width + gap;
  }
  return out;
}
