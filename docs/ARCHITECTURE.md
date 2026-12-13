# ATLAS architecture (Milestone 1)

## Layers

```
UI (React)  ──►  Vault (integrity rules)  ──►  StorageAdapter (raw file I/O)
                                                ├─ OpfsStorage   (browser, persistent)
                                                └─ MemoryStorage (tests / fallback)
NoteIndex (links, backlinks, tags, headings, MiniSearch full-text) ─ in memory, rebuilt from Markdown on launch / on demand
```

## Data rules

| Data | Location | Authoritative? |
|---|---|---|
| Note content | `<path>.md` files in the vault | **Yes** |
| Manual semantic relationships | Note frontmatter: any property whose value holds `[[links]]`, e.g. `supports: [[Thesis]]` | Yes (part of the Markdown) |
| Canvas layout (position, size, grouping) | `.atlas/canvas/*.canvas` (JSON Canvas 1.0 format) | Yes for layout only — never holds knowledge relationships |
| Search / link / graph indexes | IndexedDB | **No** — disposable, rebuilt from files |
| Deleted notes | `.trash/<timestamp>/<original path>` | Kept until the user empties trash |

## Integrity guarantees (implemented in `src/vault/vault.ts`)

- `create` never overwrites an existing file.
- `save(path, content, baseHash)` writes only when the file still matches the hash the editor started from.
  Otherwise the edit is written to `name (conflict YYYY-MM-DD HHMMSS).md` and the original is left untouched.
- Saves are verified by reading back; writes to the same path are serialized across tabs with the Web Locks API.
- `trash` moves notes to `.trash/`; nothing is destroyed. `rename` refuses to overwrite.
- Paths are normalized (Unicode NFC) and validated: no absolute paths, `..`, empty segments or characters invalid on Apple/Windows file systems.
- OPFS writes go through `createWritable`, which commits atomically on `close()`. Moves are copy → verify → delete.

## Platform notes (verified in WebKit, NOT yet on a real iPad)

- OPFS with `createWritable` and `move` works in a persistent WebKit profile.
- In ephemeral sessions (equivalent to Safari Private Browsing) `navigator.storage.getDirectory()` rejects.
  The app detects this by actually opening OPFS and reports storage as unavailable.
- Safari may evict site data after a period without use; installing to the Home Screen and requesting
  persistent storage reduce the risk. Export/backup (Milestone 7) is the real safeguard.
- **iCloud:** a web app cannot read or write iCloud Drive directly. MVP uses OPFS plus import/export via the Files app.
  Native iCloud sync (e.g. Capacitor wrapper) is deferred and unvalidated.

## Security baseline

- Content-Security-Policy meta tag: scripts from same origin only; `connect-src 'self'`
  (must be widened deliberately and only for the AI provider the user configures, Milestone 8).
- The service worker caches only the app shell and build assets, never vault data.

## Markdown engine (Milestone 3, `src/notes/`)

- `markdown.ts`: `maskCode` blanks code spans and fences while keeping offsets, so link and tag extraction,
  rendering and rewriting all agree on what counts as a link. Rendering swaps wikilinks and tags for private-use
  placeholders before micromark and puts escaped `<a data-*>` elements back afterwards.
- Rendering safety: micromark's defaults (raw HTML escaped, only safe URL protocols). The preview handles clicks
  by delegation. External links open with `noopener,noreferrer`.
- `links.ts`: deterministic resolution (exact path, then shortest path with the same name).
- `rename.ts`: rename refuses to overwrite. Link rewrites go through `Vault.save` with each note's hash, so a
  concurrently edited note gets a conflict copy instead of being overwritten.
- Autosave (`src/app/useAutosave.ts`): serialized saves, 0.8 s debounce, flushed before note switch, rename,
  trash, mode change and page hide. After a conflict the editor stops writing to the original path.

## Search (Milestone 4, `src/search/`, `NoteIndex.query`)

- One source of truth: NoteIndex owns both the link data and the MiniSearch index, and updates them together.
- Indexed fields: title (boost 4), tags (2), path (1.5), body (frontmatter stripped, link aliases used as text).
- Unlinked mentions: candidates come from the search index (exact terms), then an exact whole-word scan.
  Titles with no letters or digits fall back to a full scan.
- Snippets and highlights are built as text segments and rendered by React; no HTML injection path.

## Canvas (Milestone 5, `src/canvas/`, `src/ui/canvas/`)

- Files: `.atlas/canvas/<name>.canvas`, JSON Canvas 1.0 shape (`nodes` + `edges`), so other tools can read them.
  Unknown properties are kept on load and written back unchanged.
- Node types: `file` (a note card, rendered from the index), `text` (Markdown that lives only in the canvas), `group`.
- **Layout only.** Edges are visual connections; they are never read by the link index and never written into notes.
  Removing a card never touches the note. A connection between two note cards can be promoted to a named
  relationship (Milestone 6), only through an explicit, previewed dialog.
- Saves go through `Vault.saveCanvas` with the same hash check as notes: a concurrent change produces a conflict copy.
- A file that fails validation opens **read-only** and is never saved over.
- Renaming a note retargets cards in every canvas (`rename.ts` → `retargetFile`); a trashed note shows a placeholder card.
- Input: one Pointer Events path for touch, Pencil and mouse. One finger pans, two pinch-zoom, Pencil on empty space
  draws a selection marquee (mouse: Shift-drag). Dragging a group carries the cards fully inside it.
  Undo/redo history is kept in memory per open canvas (100 steps). The viewport is remembered per canvas in localStorage.

## Knowledge graph (Milestone 6, `src/graph/`, `src/ui/graph/`)

- **Relationships.** Body wikilinks are links (`![[…]]` = embeds). Wikilinks inside frontmatter are *named
  relationships*: the property name is the relationship (`supports: [[Thesis]]`, block or inline lists,
  quoted or bare). Obsidian reads the same format. `parseNote` returns them as `relations`; `NoteIndex.relationsFrom`
  / `relationsTo` resolve them. Renaming a note rewrites them like body links.
- **Graph model** (`model.ts`): `buildGraph(index, filter)` → notes, optional tag nodes, and link / embed /
  relation / tag edges (deduplicated; self-links and unresolved targets dropped). `localGraph` keeps nodes
  within 1–2 steps. Pure and disposable; 2,000 notes build in ~25 ms (Codespace CPU).
- **Layout and drawing:** `d3-force` (ISC, ~28 KB with its three helpers) computes positions; ATLAS draws on a
  `<canvas>` 2D context (`render.ts`) with the canvas view's pan / pinch / wheel model. Tap selects (the inspector
  follows), double-tap opens. A visually hidden list of notes is the keyboard and screen-reader path.
  Filters are remembered in localStorage; positions are not stored.
- **Promote** (`promote.ts`): `addRelation` is a pure text edit that only adds a line or list item. It refuses
  reserved names (`tags`, `aliases`), duplicates, scalar values and unreadable frontmatter. The dialog previews
  the exact line; the save uses the hash of the version that was previewed, so a concurrent change produces a
  conflict copy.
