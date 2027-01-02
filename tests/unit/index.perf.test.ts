import { expect, test } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { buildExport } from '../../src/backup/export';
import { applyImport, planImport } from '../../src/backup/import';
import { checkVault } from '../../src/vault/check';
import { buildGraph, DEFAULT_FILTER, localGraph } from '../../src/graph/model';
import { NoteIndex } from '../../src/notes/noteIndex';
import { buildTree } from '../../src/vault/tree';
import { appendFileSync } from 'node:fs';

/** Vault size for the run (default 5000 notes, about 10 MB). ATLAS_PERF_NOTES=2000 for a quicker run. */
const N = Number(process.env.ATLAS_PERF_NOTES ?? 5000);
/** Results also go to this file (vitest hides console output in some setups). */
const report = (o: object) => {
  const line = JSON.stringify(o);
  console.log(line);
  if (process.env.ATLAS_PERF_OUT) appendFileSync(process.env.ATLAS_PERF_OUT, `${line}\n`);
};

/** Upper limits at 5000 notes (about 2x what a 2-core cloud runner measured on 2026-12-16). Keep in step with docs/RELEASE.md. */
const BUDGET = { buildMs: 3000, queryMs: 50, updateMs: 16, mentionsMs: 100, graphMs: 300, treeMs: 50, backupStepMs: 5000 };

const words = 'atlas canvas graph knowledge note link system flow stock idea project reading garden memory map ocean river mountain'.split(' ');
function para(seed: number, n: number) {
  let out = '';
  for (let i = 0; i < n; i++) out += words[(seed * 31 + i * 7) % words.length] + (i % 12 === 11 ? '. ' : ' ');
  return out;
}

test.skipIf(!process.env.ATLAS_PERF)(`index performance with ${N} notes (~2 KB each)`, () => {
  const entries = Array.from({ length: N }, (_, i) => ({
    path: `Folder ${i % 20}/Note ${i}.md`,
    content: `---\ntags: [t${i % 50}]\nrelated: "[[Note ${(i * 13) % N}]]"\n---\n# Note ${i}\n\n${para(i, 300)}\n\nSee [[Note ${(i + 1) % N}]] and [[Note ${(i * 7) % N}]] #topic${i % 30}\n`,
  }));
  const bytes = entries.reduce((n, e) => n + e.content.length, 0);
  let t = performance.now();
  const idx = NoteIndex.fromEntries(entries);
  const build = performance.now() - t;
  t = performance.now();
  for (let i = 0; i < 20; i++) idx.query('river mountain');
  const query = (performance.now() - t) / 20;
  t = performance.now();
  for (let i = 0; i < 5; i++) idx.unlinkedMentions('Folder 3/Note 3.md');
  const mentions = (performance.now() - t) / 5;
  t = performance.now();
  for (let i = 0; i < 5; i++) idx.backlinks('Folder 3/Note 3.md');
  const back = (performance.now() - t) / 5;
  t = performance.now();
  idx.update('Folder 3/Note 3.md', entries[3]!.content + ' edited');
  const update = performance.now() - t;
  t = performance.now();
  const g = buildGraph(idx, { ...DEFAULT_FILTER, tags: true });
  const graph = performance.now() - t;
  t = performance.now();
  localGraph(g, 'Folder 3/Note 3.md', 2);
  const local = performance.now() - t;
  t = performance.now();
  buildTree(entries.map((e) => ({ path: e.path, kind: 'file' as const })));
  const tree = performance.now() - t;
  const result = {
    notes: N,
    MB: +(bytes / 1e6).toFixed(1),
    buildMs: Math.round(build),
    queryMs: +query.toFixed(1),
    mentionsMs: Math.round(mentions),
    backlinksMs: +back.toFixed(1),
    updateMs: +update.toFixed(1),
    graphMs: Math.round(graph),
    graphNodes: g.nodes.length,
    graphEdges: g.edges.length,
    localMs: +local.toFixed(1),
    treeMs: +tree.toFixed(1),
  };
  report(result);
  // Budget (docs/RELEASE.md), scaled from 5000 notes. What a person feels: opening the vault (build), typing in
  // search (query), saving a note (update), opening the graph, and the sidebar.
  const scale = N / 5000;
  expect(build).toBeLessThan(BUDGET.buildMs * scale);
  expect(query).toBeLessThan(BUDGET.queryMs);
  expect(update).toBeLessThan(BUDGET.updateMs);
  expect(mentions).toBeLessThan(BUDGET.mentionsMs);
  expect(graph).toBeLessThan(BUDGET.graphMs * scale);
  expect(tree).toBeLessThan(BUDGET.treeMs * scale);
});

test.skipIf(!process.env.ATLAS_PERF)(`backup performance with ${N} notes: export, plan, import, check`, async () => {
  const src = new Vault(new MemoryStorage());
  for (let i = 0; i < N; i++)
    await src.create(`Folder ${i % 20}/Note ${i}.md`, `# Note ${i}\n\n${para(i, 300)}\n\nSee [[Note ${(i + 1) % N}]]\n`);
  let t = performance.now();
  const { bytes } = await buildExport(src, new Date(), 'perf');
  const exportMs = performance.now() - t;
  const dst = new Vault(new MemoryStorage());
  t = performance.now();
  const plan = await planImport(dst, bytes, new Date());
  const planMs = performance.now() - t;
  t = performance.now();
  const r = await applyImport(dst, plan);
  const applyMs = performance.now() - t;
  t = performance.now();
  await checkVault(src);
  const checkMs = performance.now() - t;
  report({ notes: N, zipMB: +(bytes.length / 1e6).toFixed(2), exportMs: Math.round(exportMs), planMs: Math.round(planMs), applyMs: Math.round(applyMs), checkMs: Math.round(checkMs) });
  expect(r.written).toHaveLength(N);
  const scale = N / 5000;
  for (const ms of [exportMs, planMs, applyMs, checkMs]) expect(ms).toBeLessThan(BUDGET.backupStepMs * scale);
}, 30_000); // Four separately budgeted phases may legitimately exceed Vitest's 5s default.
