import { describe, expect, it } from 'vitest';
import { createLayout, readPositions, stepLayout } from '../../src/graph/layout';

describe('graph layout', () => {
  it('settles, keeps known positions as the starting point, and pulls linked dots together', () => {
    const xy = new Float32Array([0, 0, NaN, NaN, 500, 500, NaN, NaN]);
    const { nodes, sim } = createLayout({ gen: 1, count: 4, xy, links: Uint32Array.from([0, 1, 1, 2]) });
    expect(nodes[0]).toMatchObject({ x: 0, y: 0 });
    expect(nodes[2]).toMatchObject({ x: 500, y: 500 });
    let done = false;
    for (let i = 0; i < 1000 && !done; i++) done = stepLayout(sim);
    expect(done).toBe(true);
    const out = new Float32Array(8);
    readPositions(nodes, out);
    expect([...out].every(Number.isFinite)).toBe(true);
    const d = (a: number, b: number) => Math.hypot(out[a * 2]! - out[b * 2]!, out[a * 2 + 1]! - out[b * 2 + 1]!);
    expect(d(0, 1)).toBeLessThan(150); // linked: about one link length apart
  });
  it('a held dot stays where it is held and keeps the layout moving until it is let go', () => {
    const { nodes, sim } = createLayout({ gen: 1, count: 2, xy: new Float32Array([0, 0, 50, 0]), links: Uint32Array.from([0, 1]) });
    nodes[0]!.fx = 300;
    nodes[0]!.fy = 300;
    sim.alphaTarget(0.3);
    for (let i = 0; i < 400; i++) expect(stepLayout(sim)).toBe(false);
    expect(nodes[0]).toMatchObject({ x: 300, y: 300 });
    expect(Math.hypot(nodes[1]!.x! - 300, nodes[1]!.y! - 300)).toBeLessThan(150); // the linked dot followed
    nodes[0]!.fx = null;
    nodes[0]!.fy = null;
    sim.alphaTarget(0);
    let done = false;
    for (let i = 0; i < 1000 && !done; i++) done = stepLayout(sim);
    expect(done).toBe(true);
  });
});
