import { parseCanvas } from '../canvas/model';
import { parseFrontmatter, splitFrontmatter } from '../notes/frontmatter';
import { NoteIndex } from '../notes/noteIndex';
import { extname, isReserved } from '../storage/paths';
import type { Vault } from './vault';

export type CheckKind = 'unreadable' | 'damaged-canvas' | 'missing-card-note' | 'frontmatter' | 'broken-link' | 'copy' | 'unknown-file';
export interface CheckFinding {
  kind: CheckKind;
  path: string;
  detail: string;
}
export interface CheckReport {
  notes: number;
  canvases: number;
  findings: CheckFinding[];
}

export const CHECK_TITLES: Record<CheckKind, string> = {
  unreadable: "Files that can't be read",
  'damaged-canvas': 'Damaged canvases',
  'missing-card-note': 'Canvas cards pointing to missing notes',
  frontmatter: "Notes with frontmatter ATLAS can't read",
  'broken-link': "Links to notes that don't exist",
  copy: 'Conflict, imported and restored copies',
  'unknown-file': "Files ATLAS doesn't show",
};

const COPY = / \((conflict [^)]*|imported [^)]*|restored[^)]*)\)\.(md|canvas)$/;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Read-only vault check: reads every file fresh and reports problems. Never writes. */
export async function checkVault(vault: Vault): Promise<CheckReport> {
  const findings: CheckFinding[] = [];
  const notePaths = await vault.listNotes();
  const canvasPaths = await vault.listCanvases();

  const readable: { path: string; content: string }[] = [];
  for (const path of notePaths) {
    try {
      readable.push({ path, content: (await vault.read(path)).content });
    } catch (e) {
      findings.push({ kind: 'unreadable', path, detail: errMsg(e) });
    }
  }
  const index = NoteIndex.fromEntries(readable);
  const known = new Set(notePaths);

  for (const { path, content } of readable) {
    const fm = parseFrontmatter(splitFrontmatter(content).raw);
    if (fm.errors.length) findings.push({ kind: 'frontmatter', path, detail: fm.errors.join('; ') });
    for (const l of index.outgoing(path)) if (!l.to) findings.push({ kind: 'broken-link', path, detail: `[[${l.target}]]` });
    for (const r of index.relationsFrom(path)) if (!r.to) findings.push({ kind: 'broken-link', path, detail: `${r.name}: [[${r.target}]]` });
  }

  for (const path of canvasPaths) {
    let content: string;
    try {
      content = (await vault.readCanvas(path)).content;
    } catch (e) {
      findings.push({ kind: 'unreadable', path, detail: errMsg(e) });
      continue;
    }
    const { doc, errors } = parseCanvas(content);
    if (errors.length) {
      findings.push({ kind: 'damaged-canvas', path, detail: errors.join('; ') });
      continue;
    }
    const missing = [...new Set(doc.nodes.filter((n) => n.type === 'file' && n.file && !known.has(n.file)).map((n) => n.file!))];
    for (const file of missing) findings.push({ kind: 'missing-card-note', path, detail: file });
  }

  for (const path of [...notePaths, ...canvasPaths]) if (COPY.test(path)) findings.push({ kind: 'copy', path, detail: path.split('/').pop()! });

  for (const e of await vault.storage.list()) {
    if (e.kind === 'file' && !isReserved(e.path) && extname(e.path).toLowerCase() !== '.md')
      findings.push({ kind: 'unknown-file', path: e.path, detail: e.path.split('/').pop()! });
  }

  return { notes: notePaths.length, canvases: canvasPaths.length, findings };
}
