/// <reference lib="webworker" />
import { createLayout, LAYOUT_SLICE_MS, readPositions, stepLayout, type LayoutJob } from './layout';

/**
 * Runs the graph layout off the page's thread, so dragging and pinching stay smooth while a big graph settles.
 * In: a LayoutJob. Out: { gen, xy, done } after each slice of work (xy is transferred, not copied).
 */
declare const self: DedicatedWorkerGlobalScope;

let current = 0;

self.onmessage = (e: MessageEvent<LayoutJob>) => {
  const job = e.data;
  current = job.gen;
  const { nodes, sim } = createLayout(job);
  const slice = () => {
    if (job.gen !== current) return; // a newer job took over
    const done = stepLayout(sim, LAYOUT_SLICE_MS);
    const xy = new Float32Array(nodes.length * 2);
    readPositions(nodes, xy);
    self.postMessage({ gen: job.gen, xy, done }, [xy.buffer]);
    if (!done) setTimeout(slice, 0);
  };
  slice();
};
