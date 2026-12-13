# Knowledge Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Graph view of notes (links, embeds, tags, named frontmatter relationships), local graph, and promoting a canvas connection to a named relationship.

**Architecture:** Relationships are parsed from notes into `ParsedNote` and exposed by `NoteIndex`. A pure `buildGraph` turns the index into nodes/edges with filters; `d3-force` positions them; a React component draws on a `<canvas>` 2D context with the same pointer model as the canvas view. Promotion is a pure text edit (`addRelation`) saved through `Vault.save`'s hash check.

**Tech Stack:** TypeScript strict, React 19, Vite, Vitest, Playwright WebKit (iPad Pro 11), new dependency `d3-force` (+ `@types/d3-force` dev).

**Spec:** `docs/superpowers/specs/2026-12-13-knowledge-graph-design.md`

## Global Constraints

- No note is written without an explicit, confirmed user action; the graph view itself never writes.
- Frontmatter writes only add lines/items; existing lines are byte-for-byte unchanged. Unsupported shapes → refuse with a reason.
- Wikilinks inside frontmatter are relationships only (never counted as body links).
- Rendering on Canvas 2D; touch: one finger pans, two pinch-zoom; 44 pt touch targets for controls.
- Colours from existing CSS tokens (`--accent`, `--muted`, `--border`, `--fg`); light and dark mode.
- Only new runtime dependency: `d3-force`.
- Project rule: no commit without the user's explicit approval. "Commit" steps below are checkpoints (full test run); the milestone is committed once at the end, when approved.

## Review Focus

1. Renaming a note whose name appears in another note's frontmatter relationship → the relationship is rewritten too (Task 1 test).
2. Relationship to a note that doesn't exist → not drawn, listed as unresolved in the inspector, no crash (Task 2 test).
3. Promote onto a note with odd frontmatter (scalar value for the key, unparseable lines, CRLF line endings) → refuse or append correctly, never reformat (Task 3 tests).
4. Promote when the note changed since indexed (other tab) → conflict copy, original untouched (Task 5 e2e).
5. Empty vault / graph filters hiding everything → empty-state message, not a blank canvas (Task 4 e2e).

---

### Task 1: Named relationships in the note engine

**Files:**
- Modify: `src/notes/markdown.ts` (ParsedNote.relations, extraction, `rewriteLinks` covers relations)
- Modify: `src/notes/noteIndex.ts` (`relationsFrom`, `relationsTo`)
- Modify: `src/notes/rename.ts` (`referrers` counts relations)
- Test: `tests/unit/relations.test.ts`

**Interfaces:**
- Produces: `interface Relation extends WikiLink { name: string }`; `ParsedNote.relations: Relation[]` (offsets into full text);
  `NoteIndex.relationsFrom(path): { name: string; to: string | null; target: string }[]`;
  `NoteIndex.relationsTo(path): { name: string; from: string }[]`.

- [ ] **Step 1: Failing tests**
  - `extracts relations from block lists, inline lists, quoted and bare scalars`: frontmatter
    `supports:\n  - "[[Thesis]]"\n  - "[[Other|alias]]"\nrelated: ["[[A]]", "[[B]]"]\nsee: [[C]]\ntitle: plain` →
    relations `[supports→Thesis, supports→Other, related→A, related→B, see→C]`; `parsed.links` stays empty.
  - `relationsFrom / relationsTo resolve with the link resolver`; unresolved target → `to: null`.
  - `rename rewrites frontmatter relations`: rename `C.md`→`D.md` with updateLinks rewrites `see: [[C]]` to `see: [[D]]`; `planRename` lists the note as affected.
- [ ] **Step 2:** `npx vitest run tests/unit/relations.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Scan the frontmatter region (`text.slice(0, bodyOffset)`) line by line, tracking the current key (`key:` line; list items belong to the last key), and run `extractLinks` over that line's span to get offsets. `rewriteLinks` processes `[...links, ...relations]` sorted by `start`.
- [ ] **Step 4:** `npx vitest run` → all PASS (existing link tests unchanged).
- [ ] **Step 5:** Commit `Graph: named relationships from frontmatter`.

### Task 2: Graph model

**Files:**
- Create: `src/graph/model.ts`
- Test: `tests/unit/graph-model.test.ts`

**Interfaces:**
- Consumes: Task 1 index methods; `NoteIndex.outgoing`, `tags()`.
- Produces:
  ```ts
  type EdgeKind = 'link' | 'embed' | 'relation' | 'tag';
  interface GraphNode { id: string; kind: 'note' | 'tag'; label: string; degree: number }
  interface GraphEdge { source: string; target: string; kind: EdgeKind; name?: string }
  interface GraphData { nodes: GraphNode[]; edges: GraphEdge[] }
  interface GraphFilter { links: boolean; embeds: boolean; relations: boolean; tags: boolean; orphans: boolean; search: string }
  const DEFAULT_FILTER: GraphFilter // links, embeds, relations true; tags false; orphans true; search ''
  function buildGraph(index: NoteIndex, filter: GraphFilter): GraphData
  function localGraph(data: GraphData, center: string, depth: 1 | 2): GraphData
  ```
  Tag node ids are `tag:<name>`. Duplicate links between the same pair of the same kind collapse to one edge; self-links dropped; unresolved targets dropped.
- [ ] **Step 1: Failing tests:** kinds and dedupe; filter toggles remove edge kinds; `orphans: false` removes degree-0 notes; `search` keeps matching notes (title, case-insensitive) plus edges among them; `localGraph` depth 1 vs 2 on a chain A–B–C–D centred on B (`{A,B,C}` vs `{A,B,C,D}`); unresolved relation not drawn.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Perf check added to `tests/unit/index.perf.test.ts`: `buildGraph` on the 2,000-note fixture; record the time.
- [ ] **Step 6:** Commit `Graph: model, filters, local graph`.

### Task 3: Promote text edit

**Files:**
- Create: `src/graph/promote.ts`
- Test: `tests/unit/promote.test.ts`

**Interfaces:**
- Produces: `addRelation(content: string, key: string, linkText: string): { ok: true; content: string; line: string } | { ok: false; reason: string }`
  and `isValidRelationName(key: string): boolean` (`/^[A-Za-z][A-Za-z0-9_\- ]{0,39}$/`, not `tags`/`aliases`).
- [ ] **Step 1: Failing tests:** no frontmatter → prepends `---\nrelated:\n  - "[[B]]"\n---\n`; key absent → inserted before closing `---`; block list → item appended after the key's last item; inline list `[...]` → `, "[[B]]"` appended inside brackets; already present (same resolved text) → `{ok:false, reason: 'already'}`; scalar value → refused; frontmatter with parse errors → refused; CRLF file keeps CRLF; every other line unchanged (assert by splitting).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `Graph: safe frontmatter relationship insertion`.

### Task 4: Graph view (d3-force + Canvas 2D)

**Files:**
- Modify: `package.json` (add `d3-force`, dev `@types/d3-force`)
- Create: `src/ui/graph/GraphView.tsx`, `src/graph/render.ts` (draw + hit-test, pure functions over positions and a viewport)
- Modify: `src/App.tsx` (sidebar tab "Graph", `mainView: 'graph'`), `src/styles.css`
- Reuse: `src/canvas/geometry.ts` (`Viewport`, `zoomAt`, `toWorld`, `fitRect`)
- Test: `tests/unit/graph-render.test.ts`, `tests/e2e/graph.spec.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces: `GraphView` props `{ index; indexVersion; current: string | null; onOpenNote(path); onSelectNote(path | null) }`;
  `hitTest(positions: Map<string,{x:number;y:number}>, nodes: GraphNode[], view: Viewport, sx: number, sy: number): string | null` (radius `4 + 2*sqrt(degree)` world units, min 22 px screen for touch).
- UI: toolbar with toggles Links / Embeds / Relationships / Tags / Orphans (aria-pressed), search field, Local (aria-pressed) with depth 1/2, Fit. Status text `N notes · M connections`. Visually hidden but focusable list `aria-label="Graph notes"` of buttons (one per visible note: Enter/click selects, double-click/“Open” opens) — the accessible path and the e2e hook. Tap selects and highlights neighbours; double-tap opens; selected note shown in inspector via `onSelectNote`. Simulation stops after it cools (alpha < 0.02) and when unmounted. Labels drawn when zoom ≥ 0.6 or node selected/neighbour.
- [ ] **Step 1:** `npm i d3-force && npm i -D @types/d3-force`; record sizes in commit message.
- [ ] **Step 2: Failing unit tests:** `hitTest` picks the nearest node within radius, none outside; respects viewport zoom/offset.
- [ ] **Step 3:** implement render/hit-test, then GraphView and App wiring.
- [ ] **Step 4: e2e `graph.spec.ts`:** create A (`[[B]]`), B (`![[C]]`), C (frontmatter `supports: [[A]]`), D (no links) → Graph tab → status `4 notes · 3 connections`; Orphans off → `3 notes`; Tags on with `#x` in A → tag node in list; search `b` → B only (and status); Local on with current note A at depth 1 → A, B, C; empty vault → "No notes to show" message; selecting "A" in the list shows A in the inspector; Open opens the note. Also a canvas pixel check that the canvas is non-blank after layout.
- [ ] **Step 5:** `npm run build && npx vitest run && npx playwright test` → PASS.
- [ ] **Step 6:** Commit `Graph: graph view with filters and local graph`.

### Task 5: Inspector relationships + promote from canvas

**Files:**
- Modify: `src/ui/Inspector.tsx` (section "Relationships (n)": outgoing grouped by name, incoming as "name ← Note"; unresolved marked)
- Modify: `src/ui/canvas/CanvasView.tsx` (when one edge between two note cards is selected: toolbar "Make relationship…")
- Create: `src/ui/graph/PromoteDialog.tsx` (name field default `related`, preview of the exact line, Cancel / Add relationship)
- Modify: `src/App.tsx` (`promoteEdge(from, to, name)`: read note fresh via `vault.read`, `addRelation`, `vault.save(path, content, snapshot.hash)`; on conflict → banner + open conflict copy; update index; toast `Added “name” relationship to Note`)
- Test: `tests/e2e/graph.spec.ts` (promote tests), `tests/e2e/notes.spec.ts` untouched

- [ ] **Step 1: Failing e2e:** select edge Alpha→Beta on a canvas → "Make relationship…" → name `supports` → preview shows `  - "[[Beta]]"` → confirm → `Alpha.md` frontmatter contains `supports:` with `"[[Beta]]"`, body unchanged, canvas edge still present, inspector for Beta shows `supports ← Alpha`. Invalid name (`tags`) → inline error, nothing written. Edge to a text card → button absent. Conflict: second tab edits Alpha after first tab indexed it → promote writes a conflict copy and the original keeps the other tab's text.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** full suite → PASS.
- [ ] **Step 5:** Commit `Graph: relationships in inspector; promote canvas connection`.

### Task 6: Docs and verification

- [ ] Update `docs/ARCHITECTURE.md` (Graph section; data table row for relationships), `docs/BACKLOG.md` (Milestone 6 items with verified status, real-iPad check open), `README.md` if it lists features.
- [ ] Run full suite 2× for flakiness; `npm run test:perf`; record numbers in backlog.
- [ ] Commit `Milestone 6: knowledge graph` (docs) — only with the user's approval.
