import type { Rect } from './model';

export interface Viewport {
  x: number; // screen offset of world origin
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export const toWorld = (v: Viewport, sx: number, sy: number) => ({ x: (sx - v.x) / v.zoom, y: (sy - v.y) / v.zoom });

/** Zooms so the world point under (sx, sy) stays under the same screen point. */
export function zoomAt(v: Viewport, sx: number, sy: number, zoom: number): Viewport {
  const z = clampZoom(zoom);
  const w = toWorld(v, sx, sy);
  return { zoom: z, x: sx - w.x * z, y: sy - w.y * z };
}

/** Viewport showing the whole rectangle inside a screen of (width × height) with padding. */
export function fitRect(r: Rect | null, width: number, height: number, pad = 60): Viewport {
  if (!r || width <= 0 || height <= 0) return { x: width / 2, y: height / 2, zoom: 1 };
  const zoom = clampZoom(Math.min((width - pad * 2) / Math.max(r.width, 1), (height - pad * 2) / Math.max(r.height, 1), 1));
  return { zoom, x: width / 2 - (r.x + r.width / 2) * zoom, y: height / 2 - (r.y + r.height / 2) * zoom };
}

/** Point where the segment from the rect's centre towards (tx, ty) leaves the rect. */
export function rectEdgePoint(r: Rect, tx: number, ty: number): { x: number; y: number } {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = dx !== 0 ? r.width / 2 / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? r.height / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

export function edgeEndpoints(a: Rect, b: Rect) {
  const bc = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const ac = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  return { from: rectEdgePoint(a, bc.x, bc.y), to: rectEdgePoint(b, ac.x, ac.y) };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
