// Opens a generated vault in a real browser and reports what a person feels: open, search, graph.
// Usage: npm run build && npx vite preview --port 4173, then: node tests/perf/large-vault.mjs [notes]
// ATLAS_BROWSER=/path/to/chrome uses that browser instead of Playwright's Chromium.
import { chromium } from '@playwright/test';
const N = Number(process.argv[2] ?? 5000);
const b = await chromium.launch(process.env.ATLAS_BROWSER ? { executablePath: process.env.ATLAS_BROWSER } : {});
const ctx = await b.newContext({ viewport: { width: 1194, height: 834 } });
const p = await ctx.newPage();
await p.goto('http://localhost:4173/'); await p.getByRole('button', { name: 'Settings' }).waitFor();
await p.evaluate(async (N) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true });
  const words = 'atlas canvas graph knowledge note link system flow stock idea project reading garden memory map ocean river mountain'.split(' ');
  for (let i = 0; i < N; i++) {
    const dir = await root.getDirectoryHandle(`Folder ${i % 20}`, { create: true });
    const fh = await dir.getFileHandle(`Note ${i}.md`, { create: true });
    const w = await fh.createWritable();
    let body = ''; for (let k = 0; k < 300; k++) body += words[(i * 31 + k * 7) % words.length] + ' ';
    await w.write(`# Note ${i}\n\n${body}\n\nSee [[Note ${(i + 1) % N}]] #topic${i % 30}\n`); await w.close();
  }
}, N);
// First open: the cache from the empty first visit is shown at once, so the tree appears quickly, but search waits for
// the fresh build that reads every note; it also writes .atlas/index-cache.json once the index is built.
const t0 = Date.now();
await p.reload();
await p.getByRole('tree', { name: 'Notes' }).getByRole('treeitem').first().waitFor({ timeout: 120000 });
const openMs = Date.now() - t0;
const cacheSize = () =>
  p.evaluate(async () => {
    try {
      const atlas = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vault')).getDirectoryHandle('.atlas');
      return (await (await atlas.getFileHandle('index-cache.json')).getFile()).size;
    } catch {
      return 0;
    }
  });
// Wait for the full cache, not the empty one from the first visit.
for (const until = Date.now() + 120000; (await cacheSize()) < N * 1000; ) {
  if (Date.now() > until) throw new Error('index cache was not written');
  await p.waitForTimeout(500);
}
// Later opens start from the cache.
const t3 = Date.now();
await p.reload();
await p.getByRole('tree', { name: 'Notes' }).getByRole('treeitem').first().waitFor({ timeout: 120000 });
const cachedOpenMs = Date.now() - t3;
await p.getByRole('tab', { name: 'Search' }).click();
const t1 = Date.now();
await p.getByRole('searchbox').first().fill('river mountain');
await p.locator('.result').first().waitFor();
const searchMs = Date.now() - t1;
await p.getByRole('tab', { name: 'Graph' }).click();
const t2 = Date.now();
await p.getByRole('button', { name: 'Open graph' }).click();
await p.locator('canvas, svg.graph, [data-testid="graph"]').first().waitFor({ timeout: 60000 });
const graphMs = Date.now() - t2;
await p.waitForTimeout(3000);
const fps = await p.evaluate(() => new Promise((res) => { let n = 0; const s = performance.now(); const f = () => { n++; if (performance.now() - s < 2000) requestAnimationFrame(f); else res(Math.round(n / 2)); }; requestAnimationFrame(f); }));

console.log(JSON.stringify({ notes: N, firstOpenMs: openMs, cachedOpenMs, searchMs, graphOpenMs: graphMs, graphFpsAfter3s: fps }));
await b.close();
