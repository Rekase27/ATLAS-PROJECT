/** Line-based before/after comparison for Claude's rewrite of a note. No dependency. */

export type DiffRun = { kind: 'equal' | 'removed' | 'added'; lines: string[] };
export type DiffRow = { kind: 'equal' | 'removed' | 'added'; text: string } | { kind: 'skip'; count: number };

/** Above this many cells the middle of the diff is shown as one replaced block (keeps memory small on iPad). */
const MAX_CELLS = 4_200_000;

export function diffLines(a: string, b: string): DiffRun[] {
  const A = a.replace(/\r\n/g, '\n').split('\n');
  const B = b.replace(/\r\n/g, '\n').split('\n');
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const runs: DiffRun[] = [];
  const push = (kind: DiffRun['kind'], line: string) => {
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.lines.push(line);
    else runs.push({ kind, lines: [line] });
  };
  for (let i = 0; i < pre; i++) push('equal', A[i]!);
  const a2 = A.slice(pre, A.length - suf);
  const b2 = B.slice(pre, B.length - suf);
  for (const op of middle(a2, b2)) push(op.kind, op.line);
  for (let i = A.length - suf; i < A.length; i++) push('equal', A[i]!);
  return orderChanges(runs);
}

type Op = { kind: DiffRun['kind']; line: string };

function middle(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS || n > 65535 || m > 65535) {
    return [...a.map((line) => ({ kind: 'removed' as const, line })), ...b.map((line) => ({ kind: 'added' as const, line }))];
  }
  // Intern lines so comparisons are integer compares.
  const ids = new Map<string, number>();
  const id = (s: string) => ids.get(s) ?? (ids.set(s, ids.size), ids.size - 1);
  const ai = a.map(id);
  const bi = b.map(id);
  // lcs[i][j] = LCS length of a[i..] and b[j..], stored row-major in (n+1)*(m+1) cells.
  const w = m + 1;
  const lcs = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = ai[i] === bi[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ai[i] === bi[j]) {
      ops.push({ kind: 'equal', line: a[i]! });
      i++;
      j++;
    } else if (j >= m || (i < n && lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
      ops.push({ kind: 'removed', line: a[i]! });
      i++;
    } else {
      ops.push({ kind: 'added', line: b[j]! });
      j++;
    }
  }
  return ops;
}

/** Inside each change (the stretch between equal runs), removed lines come before added ones. */
function orderChanges(runs: DiffRun[]): DiffRun[] {
  const out: DiffRun[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    if (removed.length) out.push({ kind: 'removed', lines: removed });
    if (added.length) out.push({ kind: 'added', lines: added });
    removed = [];
    added = [];
  };
  for (const r of runs) {
    if (r.kind === 'equal') {
      flush();
      out.push(r);
    } else if (r.kind === 'removed') removed.push(...r.lines);
    else added.push(...r.lines);
  }
  flush();
  return out;
}

export function hasChanges(runs: DiffRun[]): boolean {
  return runs.some((r) => r.kind !== 'equal');
}

/** Rows to show: unchanged lines more than `context` lines away from a change collapse into one "skip" row. */
export function displayRows(runs: DiffRun[], context = 2): DiffRow[] {
  const rows: DiffRow[] = [];
  runs.forEach((r, k) => {
    if (r.kind !== 'equal') {
      for (const text of r.lines) rows.push({ kind: r.kind, text });
      return;
    }
    const keepHead = k > 0 ? context : 0; // lines after the previous change
    const keepTail = k < runs.length - 1 ? context : 0; // lines before the next change
    const hidden = r.lines.length - keepHead - keepTail;
    if (hidden < 2) {
      for (const text of r.lines) rows.push({ kind: 'equal', text });
      return;
    }
    for (const text of r.lines.slice(0, keepHead)) rows.push({ kind: 'equal', text });
    rows.push({ kind: 'skip', count: hidden });
    for (const text of r.lines.slice(r.lines.length - keepTail)) rows.push({ kind: 'equal', text });
  });
  return rows;
}
