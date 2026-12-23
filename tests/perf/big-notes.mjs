// Opens ATLAS with a few very large notes (like long specs copied from Notion) and reports what a person feels.
// Usage: npm run build && npx vite preview --port 4173, then: node tests/perf/big-notes.mjs [chars]
// ATLAS_BIG_FILE=/path/to/note.md uses a real note instead of the generated one (never commit such a file).
// ATLAS_PROFILE=1 also prints the functions that took the most time in each step (Chromium only).
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const CHARS = Number(process.argv[2] ?? 550000);

function generate(chars) {
  const parts = ['# Big spec\n\n'];
  let n = 0, len = 0;
  while (len < chars) {
    n++;
    const s = [
      `## ${n}. Section about runtime contracts and ownership\n\n`,
      `**Status:** Draft · see [[Other note ${n % 40}]] and [[Big spec#${n}. Section about runtime contracts and ownership|here]] #nexus\n\n`,
      'Each runtime registration must expose a stable runtime identifier, platform version, declared and verified capabilities, ' +
        'supported connector versions, permission status, availability state and known limitations. `better-sqlite3` stays conditional.\n\n',
      '| Condition | Required behaviour |\n| --- | --- |\n| Persistence unavailable | Stop new dispatch; preserve evidence |\n| Owner uncertain | Pause and reconcile |\n\n',
      '- First point with **bold** text\n- Second point with a [link](https://example.com)\n  - Nested point\n\n',
      '> Callout: approval does not authorize implementation.\n\n',
    ].join('');
    parts.push(s); len += s.length;
  }
  return parts.join('');
}
const big = process.env.ATLAS_BIG_FILE ? readFileSync(process.env.ATLAS_BIG_FILE, 'utf8') : generate(CHARS);

const b = await chromium.launch(process.env.ATLAS_BROWSER ? { executablePath: process.env.ATLAS_BROWSER } : {});
const ctx = await b.newContext({ viewport: { width: 1194, height: 834 } });
const p = await ctx.newPage();
await p.goto('http://localhost:4173/');
await p.getByRole('button', { name: 'Settings' }).waitFor();
await p.evaluate(async (big) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('vault', { create: true });
  const put = async (name, text) => {
    const w = await (await root.getFileHandle(name, { create: true })).createWritable();
    await w.write(text); await w.close();
  };
  await put('Big spec.md', big);
  await put('Big spec 2.md', big.slice(0, Math.floor(big.length * 0.8)));
  for (let i = 0; i < 40; i++) await put(`Other note ${i}.md`, `# Other ${i}\n\nruntime ownership notes\n`);
}, big);
await p.reload();
const tree = p.getByRole('tree', { name: 'Notes' });
await tree.getByRole('treeitem').first().waitFor({ timeout: 120000 });
// Measure the note itself, not the index build that runs once after launch.
await p.waitForFunction(() => performance.getEntriesByName('atlas:index-fresh').length > 0, null, { timeout: 120000 });
await p.waitForTimeout(500);

const r = { chars: big.length };
const cdp = process.env.ATLAS_PROFILE ? await ctx.newCDPSession(p) : null;
if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); }
async function step(label, fn) {
  if (!cdp) return fn();
  await cdp.send('Profiler.start');
  await fn();
  const { profile } = await cdp.send('Profiler.stop');
  const self = new Map();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((id, i) => {
    const f = byId.get(id).callFrame;
    const k = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber}`;
    self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0));
  });
  console.error(`== ${label}`);
  for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.error(`${Math.round(v / 1000)}ms ${k}`);
}
// Open in edit mode.
let t = Date.now();
const editor = p.getByRole('textbox', { name: 'Note text' });
await step('open', async () => {
  // Measured in the page, from the tap to the first frame that shows the note's text.
  const shown = p.evaluate(
    () =>
      new Promise((res) => {
        const t0 = performance.now();
        const ready = () => (document.querySelector('textarea.editor-input')?.value.length ?? 0) > 1000 || !!document.querySelector('.big-editor .cm-line');
        const tick = () => (ready() ? requestAnimationFrame(() => res(Math.round(performance.now() - t0))) : requestAnimationFrame(tick));
        tick();
      }),
  );
  await tree.getByRole('treeitem', { name: /^Big spec$/ }).click();
  r.openEditMs = await shown;
  await editor.waitFor();
});

// Typing: time from key press to the next painted frame, for 20 keys at the end of the note.
await editor.click();
await p.keyboard.press('ControlOrMeta+End');
r.keyMs = await p.evaluate(async () => {
  const ta = document.querySelector('textarea.editor-input') ?? document.querySelector('.big-editor .cm-content');
  ta.focus();
  if ('selectionStart' in ta) ta.selectionStart = ta.selectionEnd = ta.value.length;
  const times = [];
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    // What the keyboard does: an insertText edit at the caret, not a replacement of the whole value.
    document.execCommand('insertText', false, 'x');
    await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 0)));
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { median: Math.round(times[10]), worst: Math.round(times[19]) };
});
// Autosave after typing: until the status says Saved, and the longest frame meanwhile. Then the longest frame in the
// next 2.5 s, when the search entry of the edited note is refreshed (NoteIndex.SEARCH_DELAY_MS).
const watchFrames = () =>
  p.evaluate(() => {
    let worst = 0, last = performance.now(), on = true;
    const f = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; if (on) requestAnimationFrame(f); };
    requestAnimationFrame(f);
    window.__stopFrames = () => { on = false; return Math.round(worst); };
  });
t = Date.now();
await watchFrames();
await step('save', () => p.getByTestId('save-status').filter({ hasText: /^Saved$/ }).waitFor({ timeout: 30000 }));
r.saveMs = Date.now() - t;
r.longestFrameDuringSaveMs = await p.evaluate(() => window.__stopFrames());
await watchFrames();
await p.waitForTimeout(2500);
r.longestFrameAfterSaveMs = await p.evaluate(() => window.__stopFrames());

// Preview.
t = Date.now();
await step('preview', async () => {
  await p.getByRole('button', { name: 'Preview' }).click();
  await p.getByTestId('preview').locator('h2').first().waitFor({ timeout: 60000 });
  r.previewMs = Date.now() - t;
});
t = Date.now();
await step('back to edit', async () => {
  await p.getByRole('button', { name: 'Edit' }).click();
  await editor.waitFor();
  r.backToEditMs = Date.now() - t;
});

// Switch to a small note and back.
t = Date.now();
await tree.getByRole('treeitem', { name: 'Other note 1', exact: true }).click();
await p.waitForFunction(() => document.querySelector('textarea.editor-input')?.value.startsWith('# Other 1'));
r.editor = 'checked';
r.switchToSmallMs = Date.now() - t;

// Search for a word that appears in every section.
await p.getByRole('tab', { name: 'Search' }).click();
t = Date.now();
await p.getByRole('searchbox').first().fill('ownership reconcile');
await p.locator('.result').first().waitFor({ timeout: 30000 });
r.searchMs = Date.now() - t;

// Reload: cached open.
t = Date.now();
await p.reload();
await tree.getByRole('treeitem').first().waitFor({ timeout: 120000 });
r.reloadMs = Date.now() - t;

console.log(JSON.stringify(r));
await b.close();
