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
| Manual semantic relationships | Note frontmatter (default; see open decisions) | Yes (part of the Markdown) |
| Canvas layout (position, size, grouping) | `.atlas/canvas/*.json` | Yes for layout only — never holds knowledge relationships |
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
