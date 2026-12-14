import { expect, test } from 'vitest';
import { MemoryStorage } from '../../src/storage/memory';
import { Vault } from '../../src/vault/vault';
import { buildExport } from '../../src/backup/export';
import { applyImport, planImport } from '../../src/backup/import';
import { checkVault } from '../../src/vault/check';
import { buildGraph, DEFAULT_FILTER, localGraph } from '../../src/graph/model';
import { NoteIndex } from '../../src/notes/noteIndex';

const words = 'atlas canvas graph knowledge note link system flow stock idea project reading garden memory map ocean river mountain'.split(' ');
function para(seed: number, n: number) {
  let out = '';
  for (let i = 0; i < n; i++) out += words[(seed * 31 + i * 7) % words.length] + (i % 12 === 11 ? '. ' : ' ');
  return out;
}

test.skipIf(!process.env.ATLAS_PERF)('index performance with 2000 notes (~2 KB each)', () => {
  const entries = Array.from({ length: 2000 }, (_, i) => ({
    path: `Folder ${i % 20}/Note ${i}.md`,
    content: `---\ntags: [t${i % 50}]\nrelated: "[[Note ${(i * 13) % 2000}]]"\n---\n# Note ${i}\n\n${para(i, 300)}\n\nSee [[Note ${(i + 1) % 2000}]] and [[Note ${(i * 7) % 2000}]] #topic${i % 30}\n`,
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
  console.log(JSON.stringify({ graphMs: Math.round(graph), graphNodes: g.nodes.length, graphEdges: g.edges.length, localMs: +local.toFixed(1) }));
  console.log(JSON.stringify({ notes: 2000, MB: +(bytes / 1e6).toFixed(1), buildMs: Math.round(build), queryMs: +query.toFixed(1), mentionsMs: Math.round(mentions), backlinksMs: +back.toFixed(1), updateMs: +update.toFixed(1) }));
});

test.skipIf(!process.env.ATLAS_PERF)('backup performance with 2000 notes: export, plan, import, check', async () => {
  const src = new Vault(new MemoryStorage());
  for (let i = 0; i < 2000; i++)
    await src.create(`Folder ${i % 20}/Note ${i}.md`, `# Note ${i}\n\n${para(i, 300)}\n\nSee [[Note ${(i + 1) % 2000}]]\n`);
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
  console.log(JSON.stringify({ zipMB: +(bytes.length / 1e6).toFixed(2), exportMs: Math.round(exportMs), planMs: Math.round(planMs), applyMs: Math.round(applyMs), checkMs: Math.round(checkMs) }));
  expect(r.written).toHaveLength(2000);
  for (const ms of [exportMs, planMs, applyMs, checkMs]) expect(ms).toBeLessThan(5000);
});
