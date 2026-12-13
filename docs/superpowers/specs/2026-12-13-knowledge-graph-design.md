# Milestone 6: Knowledge graph — design

Approved 2026-12-13.

## Intent

See how ideas connect. The canvas is the user's own arrangement; the graph is the truth derived from the notes.
Markdown stays authoritative: the graph is a disposable view rebuilt from files.

## Goals

- Automatic relationships: wikilinks, embeds (`![[…]]`) and tags, from the existing NoteIndex.
- Manual, named relationships stored in frontmatter: any property whose value contains `[[links]]`
  is a relationship named after the property, e.g. `supports: ["[[Thesis]]"]` (Obsidian-compatible).
- Graph view: notes as dots sized by degree; links solid, embeds dashed, named relationships coloured by name;
  tags as optional dots. Filters per kind, search box, hide orphans. Tap selects, double-tap opens.
- Local graph around the current note, depth 1 or 2.
- Promote a canvas connection to a named relationship: explicit action, name prompt (default `related`),
  preview of the line to be added, hash-checked save (conflict copy on concurrent change).

## Non-goals

Graph-based editing (dragging to create links), persisted graph positions, 3D, graph analytics, link types in the body.

## Anti-goals

- The graph or canvas never writes to a note without an explicit, confirmed user action.
- Frontmatter writes never rewrite or reformat lines ATLAS didn't add; unparseable frontmatter → refuse, don't guess.

## Constraints

- iPad Safari: drawing on a `<canvas>` 2D context (not thousands of DOM/SVG nodes); touch pan/pinch like the canvas.
- New dependency approved: `d3-force` (ISC, plus d3-dispatch, d3-quadtree, d3-timer). Layout only; rendering is ours.
- Index stays in memory, derived from files.

## Approaches considered

1. **d3-force layout + own Canvas 2D renderer** — small, proven layout; full control of touch. *Chosen.*
2. Cytoscape.js — complete but ~400 KB and its own gesture model.
3. sigma.js + graphology — WebGL, great for huge graphs, more machinery than needed now.
4. Hand-written force layout — no dependency, more code to maintain.

## Decided details

- Relationship extraction reads the raw frontmatter lines (so `key: [[X]]`, `key: "[[X]]"`, inline lists and
  block lists all work), resolving targets with the same LinkResolver as body links.
- Wikilinks inside frontmatter count only as named relationships, not as plain links (no double edges).
- The inspector lists a note's named relationships (outgoing and incoming).
- Promote writes: if the key exists as a block list, append `  - "[[Target]]"`; if it is an inline list, append
  to it; if absent, add `key:\n  - "[[Target]]"` at the end of the frontmatter; if no frontmatter, create it.
  Any other shape (scalar value, unparseable lines) → refuse with an explanation. The canvas edge is kept.
- Graph entry point: a "Graph" sidebar tab opens the global graph in the main pane; a "Local graph" toggle
  centres on the current note.

## Left to the builder

Force parameters, colour palette for relationship names (from existing design tokens), label visibility by zoom,
performance limits (target: 2,000 notes interactive on iPad; verify with the perf harness in Codespace).
