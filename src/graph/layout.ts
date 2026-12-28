import { forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';

/**
 * The graph's force layout, shared by the background worker (layoutWorker.ts) and the fallback that runs on the page
 * when workers are unavailable. Nodes are addressed by index; `xy` holds x, y pairs (NaN where a node has no place yet).
 */
export type LayoutNode = SimulationNodeDatum;

export interface LayoutJob {
  /** Increases with every new job; answers for an older job are ignored. */
  gen: number;
  count: number;
  xy: Float32Array;
  /** Index pairs: source, target, source, target… */
  links: Uint32Array;
}

/** Milliseconds of layout work in one go before positions are handed over for drawing. */
export const LAYOUT_SLICE_MS = 12;

export function createLayout(job: LayoutJob): { nodes: LayoutNode[]; sim: Simulation<LayoutNode, undefined> } {
  const nodes: LayoutNode[] = [];
  for (let i = 0; i < job.count; i++) {
    const x = job.xy[i * 2]!;
    const y = job.xy[i * 2 + 1]!;
    nodes.push(Number.isNaN(x) || Number.isNaN(y) ? {} : { x, y });
  }
  const links: SimulationLinkDatum<LayoutNode>[] = [];
  for (let i = 0; i < job.links.length; i += 2) links.push({ source: job.links[i]!, target: job.links[i + 1]! });
  const sim = forceSimulation(nodes)
    .force('link', forceLink<LayoutNode, SimulationLinkDatum<LayoutNode>>(links).distance(70))
    .force('charge', forceManyBody().strength(-160).distanceMax(500))
    .force('x', forceX(0).strength(0.04))
    .force('y', forceY(0).strength(0.04))
    .alphaMin(0.02)
    .stop();
  return { nodes, sim };
}

/** Steps the layout for up to `ms` milliseconds (at least once). Returns true when it has settled. */
export function stepLayout(sim: Simulation<LayoutNode, undefined>, ms: number): boolean {
  const until = performance.now() + ms;
  do sim.tick();
  while (sim.alpha() >= sim.alphaMin() && performance.now() < until);
  return sim.alpha() < sim.alphaMin();
}

export function readPositions(nodes: LayoutNode[], out: Float32Array): void {
  for (let i = 0; i < nodes.length; i++) {
    out[i * 2] = nodes[i]!.x ?? 0;
    out[i * 2 + 1] = nodes[i]!.y ?? 0;
  }
}
