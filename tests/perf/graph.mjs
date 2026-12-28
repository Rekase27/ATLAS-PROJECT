// Measures how smooth the graph feels with a large, well-linked vault: frames while the layout settles, and while panning.
// Usage (ATLAS_CPU=4 to slow the CPU): npm run build && npx vite preview --port 4173, then: node tests/perf/graph.mjs [notes]
// ATLAS_BROWSER=/path/to/chrome uses that browser instead of Playwright's Chromium.
import { chromium } from '@playwright/test';
const N = Number(process.argv[2] ?? 1500);
const b = await chromium.launch(process.env.ATLAS_BROWSER ? { executablePath: process.env.ATLAS_BROWSER } : {});
const ctx = await b.newContext({ viewport: { width: 1194, height: 834 } });
const p = await ctx.newPage();
// ATLAS_CPU=4 slows the CPU down four times, closer to a tablet.
if (process.env.ATLAS_CPU) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.ATLAS_CPU) });
// Counts redraws: the graph clears its canvas once per drawing.
await p.addInitScript(() => {
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  window.__draws = 0;
  CanvasRenderingContext2D.prototype.clearRect = function (...a) {
    window.__draws++;
    return clear.apply(this, a);
  };
});
await p.goto('http://localhost:4173/');
await p.getByRole('button', { name: 'Settings' }).waitFor();
await p.evaluate(async (N) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true });
  for (let i = 0; i < N; i++) {
    const fh = await root.getFileHandle(`Note ${i}.md`, { create: true });
    const w = await fh.createWritable();
    const links = [1, 7, 31].map((k) => `[[Note ${(i * k + 3) % N}]]`).join(' ');
    await w.write(`# Note ${i}\n\nSee ${links} #topic${i % 40}\n`);
    await w.close();
  }
}, N);
await p.reload();
await p.getByRole('tree', { name: 'Notes' }).getByRole('treeitem').first().waitFor({ timeout: 120000 });
await p.getByRole('tab', { name: 'Graph' }).click();

// Frame times recorded in the page.
const startFrames = () =>
  p.evaluate(() => {
    const w = window;
    w.__frames = [];
    w.__draws0 = w.__draws;
    w.__t0 = performance.now();
    let last = performance.now();
    w.__stop = false;
    const f = (t) => {
      w.__frames.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
const stopFrames = () =>
  p.evaluate(() => {
    const w = window;
    w.__stop = true;
    const fr = w.__frames.slice(1).sort((a, b) => a - b);
    const avg = fr.reduce((a, b) => a + b, 0) / fr.length;
    const updatesPerSec = Math.round(((w.__draws - w.__draws0) * 1000) / (performance.now() - w.__t0));
    return { updatesPerSec, fps: Math.round(1000 / avg), p95Ms: Math.round(fr[Math.floor(fr.length * 0.95)]) };
  });

const t0 = Date.now();
await p.getByRole('button', { name: 'Open graph' }).click();
await p.getByTestId('graph-canvas').waitFor({ timeout: 60000 });
await startFrames();
await p.waitForTimeout(3000);
const settling = await stopFrames();
const openMs = Date.now() - t0;

// Tags on: the biggest graph.
await p.getByRole('button', { name: 'Tags' }).click();
await p.waitForTimeout(Number(process.env.ATLAS_SETTLE ?? 4000));
if (process.env.ATLAS_PROFILE)
  await p.evaluate(() => {
    const P = CanvasRenderingContext2D.prototype;
    window.__cost = {};
    for (const m of ['stroke', 'fill', 'fillText', 'arc', 'lineTo', 'clearRect']) {
      const orig = P[m];
      P[m] = function (...a) {
        const t = performance.now();
        const r = orig.apply(this, a);
        window.__cost[m] = (window.__cost[m] ?? 0) + performance.now() - t;
        window.__cost[m + '#'] = (window.__cost[m + '#'] ?? 0) + 1;
        return r;
      };
    }
  });
const cdp = process.env.ATLAS_CPUPROFILE ? await ctx.newCDPSession(p) : null;
if (cdp) {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.start');
}
// Pan inside the page: one pointer move per frame, so the numbers are the app's own cost, not the test driver's.
const panning = await p.evaluate(
  () =>
    new Promise((res) => {
      const el = document.querySelector('.canvas.graph');
      const r = el.getBoundingClientRect();
      const ev = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, bubbles: true, clientX: x, clientY: y, pointerType: 'touch', isPrimary: true }));
      let x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      ev('pointerdown', x, y);
      const draws0 = window.__draws;
      const t0 = performance.now();
      const times = [];
      let last = performance.now();
      let i = 0;
      const f = (t) => {
        times.push(t - last);
        last = t;
        x += 3;
        ev('pointermove', x, y + Math.sin(i / 8) * 40);
        if (++i < 150) requestAnimationFrame(f);
        else {
          ev('pointerup', x, y);
          const fr = times.slice(2).sort((a, b) => a - b);
          const avg = fr.reduce((a, b) => a + b, 0) / fr.length;
          const updatesPerSec = Math.round(((window.__draws - draws0) * 1000) / (performance.now() - t0));
          res({ updatesPerSec, fps: Math.round(1000 / avg), p95Ms: Math.round(fr[Math.floor(fr.length * 0.95)]) });
        }
      };
      requestAnimationFrame(f);
    }),
);
if (cdp) {
  const { profile } = await cdp.send('Profiler.stop');
  const self = new Map();
  const dt = profile.timeDeltas;
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((id, i) => {
    const n = byId.get(id);
    const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`;
    self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0) / 1000);
  });
  console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${Math.round(v)}ms ${k}`).join('\n'));
}
const status = await p.getByTestId('graph-status').textContent();
const cost = process.env.ATLAS_PROFILE ? await p.evaluate(() => Object.fromEntries(Object.entries(window.__cost).map(([k, v]) => [k, Math.round(v)]))) : undefined;
console.log(JSON.stringify({ notes: N, status, openPlus3sMs: openMs, settling, panning, cost }));
await b.close();
