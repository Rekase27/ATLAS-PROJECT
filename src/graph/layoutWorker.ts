/// <reference lib="webworker" />
import { createLayout, readPositions, type LayoutJob, type LayoutMessage } from './layout';

/**
 * Runs the graph layout off the page's thread, so the graph can keep moving (settling, or following a dragged dot)
 * while touch and drawing stay smooth. One step per frame, like an animation; every step's positions are sent back
 * (transferred, not copied) as { gen, xy, done }.
 */
declare const self: DedicatedWorkerGlobalScope;

let gen = 0;
let layout: ReturnType<typeof createLayout> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const FRAME_MS = 16;

function run() {
  if (timer !== null) return;
  const step = () => {
    timer = null;
    if (!layout) return;
    const { nodes, sim } = layout;
    sim.tick();
    const done = sim.alpha() < sim.alphaMin() && sim.alphaTarget() === 0;
    const xy = new Float32Array(nodes.length * 2);
    readPositions(nodes, xy);
    self.postMessage({ gen, xy, done }, [xy.buffer]);
    if (!done) timer = setTimeout(step, FRAME_MS);
  };
  timer = setTimeout(step, 0);
}

self.onmessage = (e: MessageEvent<LayoutMessage>) => {
  const m = e.data;
  if (m.type === 'start') {
    gen = m.job.gen;
    layout = createLayout(m.job as LayoutJob);
    run();
    return;
  }
  if (!layout || m.gen !== gen) return;
  const n = layout.nodes[m.index];
  if (!n) return;
  if (m.type === 'drag') {
    n.fx = m.x;
    n.fy = m.y;
    layout.sim.alphaTarget(0.3);
    if (layout.sim.alpha() < 0.3) layout.sim.alpha(0.3);
  } else {
    n.fx = null;
    n.fy = null;
    layout.sim.alphaTarget(0);
  }
  run();
};
