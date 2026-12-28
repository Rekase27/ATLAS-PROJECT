import { describe, expect, it } from 'vitest';
import type { GraphNode } from '../../src/graph/model';
import { draw, hitTest, nodeRadius, type Palette } from '../../src/graph/render';

const node = (id: string, degree = 0): GraphNode => ({ id, kind: 'note', label: id, degree });
const nodes = [node('a'), node('b', 9)];
const pos = new Map([
  ['a', { x: 0, y: 0 }],
  ['b', { x: 100, y: 0 }],
]);

describe('nodeRadius', () => {
  it('grows with degree', () => {
    expect(nodeRadius(0)).toBe(4);
    expect(nodeRadius(9)).toBe(10);
  });
});

describe('hitTest', () => {
  it('picks the nearest node within its touch radius, none outside', () => {
    const v = { x: 0, y: 0, zoom: 1 };
    expect(hitTest(pos, nodes, v, 3, 2)).toBe('a');
    expect(hitTest(pos, nodes, v, 21, 0)).toBe('a'); // min 22 px touch target
    expect(hitTest(pos, nodes, v, 50, 0)).toBeNull();
    expect(hitTest(pos, nodes, v, 92, 0)).toBe('b');
  });
  it('respects viewport offset and zoom', () => {
    const v = { x: 200, y: 100, zoom: 2 };
    // world (100, 0) → screen (400, 100)
    expect(hitTest(pos, nodes, v, 400, 100)).toBe('b');
    expect(hitTest(pos, nodes, v, 200, 100)).toBe('a');
    expect(hitTest(pos, nodes, v, 300, 100)).toBeNull();
  });
  it('ignores nodes without a position', () => {
    expect(hitTest(new Map(), nodes, { x: 0, y: 0, zoom: 1 }, 0, 0)).toBeNull();
  });
});

describe('draw', () => {
  const palette: Palette = { fg: '#000', muted: '#666', border: '#ccc', accent: '#00f', surface: '#fff', relations: ['#00f'] };
  function fakeCtx() {
    const alphas: number[] = [];
    const ctx = { globalAlpha: 1, fill: () => alphas.push(ctx.globalAlpha) } as Record<string, unknown> & { globalAlpha: number };
    for (const m of ['setTransform', 'clearRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'arc', 'fillText', 'setLineDash']) ctx[m] = () => undefined;
    return { ctx: ctx as unknown as CanvasRenderingContext2D, alphas };
  }
  const args = (selected: string | null) => ({ nodes, edges: [], pos, view: { x: 0, y: 0, zoom: 1 }, width: 100, height: 100, dpr: 1, selected, palette, relationNames: [] });
  it('dims nodes away from the selection', () => {
    const { ctx, alphas } = fakeCtx();
    draw(ctx, args('a'));
    expect(alphas).toEqual([1, 0.2]);
  });
  it('a selection that is no longer shown (filtered out) dims nothing', () => {
    const { ctx, alphas } = fakeCtx();
    draw(ctx, args('gone'));
    expect(alphas).toEqual([1]); // both dots in one fill, nothing faded
  });
  it('draws dots that look alike with one fill, and skips what is off screen', () => {
    const many = Array.from({ length: 50 }, (_, i) => node(`n${i}`));
    const at = new Map(many.map((n, i) => [n.id, { x: i < 40 ? i : 5000 + i, y: 0 }]));
    const calls = { arc: 0, fill: 0, text: 0 };
    const { ctx } = fakeCtx();
    const c = ctx as unknown as Record<string, unknown>;
    c.arc = () => calls.arc++;
    c.fill = () => calls.fill++;
    c.fillText = () => calls.text++;
    draw(ctx, { ...args(null), nodes: many, pos: at, width: 400, height: 300 });
    expect(calls).toEqual({ arc: 40, fill: 1, text: 40 });
  });
  it('a crowded view drawn while moving leaves out labels and dashes', () => {
    const many = Array.from({ length: 200 }, (_, i) => node(`n${i}`, 1));
    const at = new Map(many.map((n, i) => [n.id, { x: i % 20, y: Math.floor(i / 20) }]));
    const edges = many.slice(1).map((n, i) => ({ source: many[i]!.id, target: n.id, kind: 'embed' as const }));
    const dashes: number[][] = [];
    let text = 0;
    const { ctx } = fakeCtx();
    const c = ctx as unknown as Record<string, unknown>;
    c.setLineDash = (d: number[]) => dashes.push(d);
    c.fillText = () => text++;
    draw(ctx, { ...args(null), nodes: many, edges, pos: at, width: 400, height: 300, moving: true });
    expect(text).toBe(0);
    expect(dashes.every((d) => d.length === 0)).toBe(true);
    text = 0;
    dashes.length = 0;
    draw(ctx, { ...args(null), nodes: many, edges, pos: at, width: 400, height: 300 });
    expect(text).toBeGreaterThan(0);
    expect(dashes.some((d) => d.length > 0)).toBe(true);
  });
});
