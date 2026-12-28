import { describe, expect, it } from 'vitest';
import { createLayout, readPositions, stepLayout } from '../../src/graph/layout';

describe('graph layout', () => {
  it('settles, keeps known positions as the starting point, and pulls linked dots together', () => {
    const xy = new Float32Array([0, 0, NaN, NaN, 500, 500, NaN, NaN]);
    const { nodes, sim } = createLayout({ gen: 1, count: 4, xy, links: Uint32Array.from([0, 1, 1, 2]) });
    expect(nodes[0]).toMatchObject({ x: 0, y: 0 });
    expect(nodes[2]).toMatchObject({ x: 500, y: 500 });
    let done = false;
    for (let i = 0; i < 1000 && !done; i++) done = stepLayout(sim, 5);
    expect(done).toBe(true);
    const out = new Float32Array(8);
    readPositions(nodes, out);
    expect([...out].every(Number.isFinite)).toBe(true);
    const d = (a: number, b: number) => Math.hypot(out[a * 2]! - out[b * 2]!, out[a * 2 + 1]! - out[b * 2 + 1]!);
    expect(d(0, 1)).toBeLessThan(150); // linked: about one link length apart
  });
});
