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
    expect(alphas).toEqual([1, 1]);
  });
});
