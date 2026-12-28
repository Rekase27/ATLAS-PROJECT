# ATLAS backlog

Status: `[x]` done and verified · `[ ]` to do · `[~]` partially done · `[!]` blocked · `[-]` deferred.
A task is checked only when tested, not just written.

No backlog existed before 2026-12-12. This one was drafted from the approved milestone list. Replace or merge it if an official backlog exists.

## Milestone 1: Project foundation

- [x] Git repository initialized (local only, no remote, nothing committed)
- [x] TypeScript (strict) + Vite + React project, production build
- [x] Unit test runner (Vitest)
- [x] E2E test runner (Playwright WebKit, iPad Pro 11 profile)
- [x] Vault path validation and normalization
- [x] StorageAdapter interface + MemoryStorage + OpfsStorage
- [x] Vault integrity layer: no-overwrite create, conflict copies, trash, safe rename, verified saves, cross-tab locks
- [x] OPFS availability probe (detects private-browsing style blocking)
- [x] Web app manifest, icons, iOS meta tags
- [x] Service worker: app-shell offline caching (verified offline reload in WebKit)
- [x] Persistent-storage status and request button
- [x] Architecture and backlog docs
- [-] Linting (ESLint): decided 2026-12-17 not to add for v1. Strict `tsc` plus CI is the gate; revisit if more people contribute.
- [!] Verification on a real iPad (Safari and Home Screen install): needs your device
- [x] Older Safari without `createWritable`: **reversed 2026-12-18** after the owner's iPad turned out to be one of them. Writes go through a dedicated worker with a sync access handle (`src/storage/opfsWorker.ts`), chosen by a write/read-back probe; Settings shows "compatibility mode" (e2e with createWritable removed)

## Milestone 2: Application shell and design

- [x] Three-pane layout: file-tree sidebar, note pane, inspector; toggleable, choice remembered
- [x] Compact layout ≤ 700 px (Slide Over / narrow Split View): side panes become overlays with a scrim and close after a choice
- [x] Design tokens (type, spacing, radius, colour) for light and dark mode; 44 pt touch targets; safe-area insets; reduced motion
- [x] Opens the device vault in OPFS. If storage is blocked, falls back to a temporary in-memory vault with a visible warning
- [x] Empty states (empty vault, nothing selected), loading and error screens
- [x] New note dialog (folders via "/"); refuses duplicates and invalid paths with an inline error
- [x] Move to Trash with confirmation; content kept in `.trash/` (verified in e2e)
- [x] Settings dialog: storage diagnostics, self-check, shortcut list; iCloud stated as not available
- [x] Hardware keyboard shortcuts: ⌘N new note, ⌘\ sidebar, ⇧⌘I inspector, ⌘, settings
- [x] Accessible structure: landmarks, tree roles, native modal dialogs, focus-visible rings
- [!] Real-iPad check: Safari may reserve ⌘N for "new window"; split-view sizes; Pencil and touch feel
- [-] Multiple vaults / vault switcher: deferred (single device vault for MVP)
- [x] Folder create, rename/move and move to Trash: done 2026-12-23 (folder ⋯ actions)
- [x] Drag and drop in the tree: done 2026-12-28 (mouse drags; finger or Pencil holds, then drags; drop on a folder, a note's folder or empty space for the top; links are offered an update)
- [ ] Real-iPad check: hold-to-drag feel, and that the list does not scroll while dragging
- [x] Tree keyboard navigation with arrow keys: done in Milestone 9

## Milestone 3: Markdown note engine

- [x] Markdown rendering with micromark + GFM (tables, task lists, strikethrough, autolinks)
- [x] Safe rendering: raw HTML escaped, dangerous URL schemes dropped, no inline handlers (unit + e2e verified)
- [x] Frontmatter split + safe subset parser (scalars, inline and block lists); unsupported lines reported, never rewritten
- [x] Wikilinks `[[Name]]`, `[[Folder/Name]]`, `#heading`, `|alias`, `![[embed]]`; ignored inside code
- [x] Tags in the body and in frontmatter; ignored in headings, URLs, code and anchors
- [x] Link resolution: by path suffix or by name (shortest path wins), case-insensitive, Unicode-normalized
- [x] Source editor with debounced autosave (0.8 s) through hash-checked `Vault.save`; flush on blur, note switch, page hide and mode switch
- [x] Conflict handling in the UI: a save onto a changed note writes a conflict copy, opens it, and shows a banner (verified with two tabs)
- [x] Edit / Preview toggle (⌘E, remembered); clicking a link opens the note; unresolved link → confirm → create
- [x] Inspector: properties, tags, backlinks, outgoing links (unresolved marked), outline
- [x] Rename / move with optional link updates (preview of affected notes, conflict-safe writes, author's link style kept)
- [x] Link index derived from files; "Rebuild index" in Settings
- [x] Index is held in memory, cached in `.atlas/index-cache.json` for fast launches, and rebuilt from the files on every launch.
- [x] Image embeds (`![[name.png]]`) and Markdown images show in Preview: done 2026-12-23
- [x] Note embeds: done 2026-12-28. `![[Note]]` or `![[Note#Heading]]` on a line of its own shows the note in Preview (3 levels deep, loops stopped, long notes cut at 20,000 characters); inside a sentence it stays a link
- [-] Rich editor (syntax highlighting, live preview): decided 2026-12-17 to keep the textarea for v1 (Scribble, dictation and the iPad keyboard work natively). Since 2026-12-23 only notes of 100,000+ characters use CodeMirror, for speed; syntax colouring stays deferred
- [x] Folder create/rename/delete as standalone actions: done 2026-12-23
- [x] iOS Smart Punctuation: curly-quoted frontmatter values are read like straight ones (unit test)
- [ ] Real-iPad check: on-screen keyboard behaviour around the editor

## Milestone 4: Search and knowledge navigation

- [x] Full-text search (MiniSearch): title, path, tags and body, with title boosted. Prefix matching, one-typo tolerance, all terms required
- [x] Search index lives inside NoteIndex, so it is updated with every save/create/trash/rename and rebuilt with "Rebuild index"
- [x] Frontmatter values are not searchable (deliberate; avoids surfacing hidden metadata)
- [x] Search panel (⇧⌘F) with result count and highlighted snippets, rendered as text and never as HTML
- [x] Quick switcher (⌘O): fuzzy title/path match, arrow keys + Enter, recent notes first, "Create …" when nothing matches
- [x] Tag browser: all tags with counts → notes; clicking a #tag in preview opens it
- [x] Unlinked mentions in the inspector: whole-word, case-insensitive, outside code/links/frontmatter
- [x] Performance check (`npm run test:perf`, 2,000 notes / 4.1 MB, Codespace CPU): build 0.7 s, search 6 ms, mentions 5 ms, backlinks 2 ms, single-note update 1 ms
- [x] Intermittent unlinked-mentions e2e failure: the test typed before the clicked note had loaded; it now waits for the note (3/3 passes)
- [-] "Link this mention" action (would edit other notes; needs a confirmation design)
- [x] Search operators: done 2026-12-28 (`tag:`/`#tag`, `path:`, `"exact phrase"`, `-word`)
- [-] Saved searches: deferred
- [x] Faster launch on large vaults: index cache in `.atlas/` (Milestone 10 follow-up; OPFS file rather than IndexedDB, so it lives and is cleared with the vault)
- [ ] Real-iPad check: ⌘O / ⇧⌘F may be taken by Safari; search speed on the device

## Milestone 5: Visual canvas

- [x] `.atlas/canvas/*.canvas` files in JSON Canvas 1.0 format; unknown properties preserved; invalid files open read-only and are never overwritten
- [x] Note cards (rendered note), Markdown text cards, groups (renameable; dragging a group moves the cards inside it)
- [x] Visual connections between two cards; stored only in the canvas, never in notes or the link index (verified: note files unchanged)
- [x] Pan (one finger / wheel), pinch-zoom (two pointers) and ⌘/ctrl-wheel zoom, Fit; viewport remembered per canvas
- [x] Pencil-friendly selection: Pencil on empty space draws a marquee (Shift-drag with a mouse); Shift/⌘-tap adds to the selection
- [x] Freeform drag with 20 px snap (toggle), resize handle, arrow-key nudge (Shift = 100 px)
- [x] Structured arrangement: grid, column, row (selection, or all cards)
- [x] Undo/redo (⌘Z / ⇧⌘Z, toolbar); remove from canvas never deletes notes
- [x] Hash-checked autosave; concurrent edit in another tab → conflict copy opened with a banner (verified with two tabs)
- [x] Note rename retargets cards in every canvas; trashed notes show a placeholder card
- [x] Canvas sidebar tab, new canvas, move canvas to Trash; inspector shows the selected note card's details
- [x] Fixed: canvas shortcuts (⌘A, Delete, arrows) didn't work after tapping a toolbar button. Pointer capture failures no longer break gestures
- [x] Promote a visual connection to a real relationship: done in Milestone 6
- [-] Edge labels and colours editing UI (labels from other tools are displayed and kept)
- [x] Images on canvas cards: done 2026-12-23
- [-] PDFs on the canvas: deferred
- [ ] Real-iPad check: pinch and Pencil feel, Safari's own pinch-zoom/gesture conflicts, performance with many note cards

## Milestone 6: Knowledge graph

- [x] Automatic relationships: links, embeds and tags from the note index
- [x] Named manual relationships in frontmatter (`supports: [[Note]]`, block/inline lists, quoted or bare); renames rewrite them
- [x] Inspector "Relationships" section (outgoing → and incoming ←; unresolved marked)
- [x] Graph view: d3-force layout, Canvas 2D drawing; links solid, embeds dashed, relationships coloured by name with a legend, optional tag dots
- [x] Filters (links, embeds, relationships, tags, unlinked notes) remembered; title filter; empty-state messages
- [x] Local graph around the current note, 1 or 2 steps
- [x] Tap selects (inspector follows), double-tap / "Open note" opens; pan, pinch, wheel zoom, Fit; keyboard list of notes
- [x] Promote a canvas connection between two note cards to a named relationship: name check, preview of the exact line, conflict copy if the note changed (verified in e2e)
- [x] Performance (2,000 notes, Codespace CPU): graph build 23 ms (2,080 nodes / 9,994 edges), local graph 14 ms
- [x] Dragging dots: done 2026-12-28 (the linked dots follow; the layout floats into place again, one step per frame, in the worker)
- [-] Saved graph positions, arrowheads for direction (non-goals for now)
- [-] Promote from the graph view itself (only from the canvas for now)
- [x] Graph lag (reported on the iPad, 2026-12-28): layout moved to a worker, the viewport out of React state, off-screen items skipped, alike lines and dots drawn together, dashes and most labels left out while a crowded view moves. 1,500 notes, CPU slowed 4×: redraws while panning 6 → 19 a second; 60 at normal speed (`node tests/perf/graph.mjs`)
- [ ] Real-iPad check: graph frame rate with a large vault, pinch feel, label legibility

## Milestone 7: Local storage reliability and recovery
- [x] Export vault: `ATLAS-YYYY-MM-DD.zip` of every note and canvas plus `.atlas/export.json` (hashes), checked after zipping before it is offered; Share sheet when available, otherwise a download (verified in WebKit e2e)
- [x] Import from zip with merge: preview first; new files added, identical skipped, differing files kept and the imported one saved as "Name (imported date)"; never overwrites; unsafe paths and other file types refused; 200 MB / 500 MB / 20 MB limits
- [x] Backup reminder: last export shown in Settings; sidebar notice after 7 days with changes, dismissible for 24 h; eviction-risk note when storage is not persistent
- [x] Trash browser: grouped by day, preview, restore (beside a same-named note as "(restored)"), delete forever and Empty Trash with confirmation
- [x] Index rebuild (Settings, since M3) and "Check vault": read-only report of unreadable files, damaged canvases, cards to missing notes, unreadable frontmatter, broken links, conflict/imported/restored copies, unknown files
- [x] Storage warnings at 80% / 95% of quota; "storage full" on save keeps the text, shows a banner and retries when there is room
- [x] Performance (2,000 notes, Codespace CPU): export 0.8 s (0.6 MB zip), import plan 0.06 s + write 0.17 s, vault check 0.6 s
- [ ] Real-iPad check: Share sheet saves the zip to Files; picker imports from Files / iCloud Drive; Home Screen vs Safari; real quota numbers
- [-] iCloud sync: deferred until a native-wrapper spike is approved and tested on devices
- [x] Images are included in backups and imports: done 2026-12-23
- [-] Partial exports, encrypted zips, automatic trash expiry (non-goals for now)

## Milestone 8: AI knowledge assistant
- [x] Provider: hand-off to the user's own Claude app (Share sheet or Copy) — no key, no network, no paid service. An API-key target stays possible later behind the `AskTarget` seam (needs approval: paid, and a wider CSP)
- [x] Explicit per-request context selection: starts with the open note only; add by search or from linked notes (unticked); never the whole vault; exact message shown before sending
- [x] AI edits as diffs: paste Claude's reply, see a −/+ comparison, Apply or Save as new note; the previous version goes to the Trash first ("(before Claude)"); Undo for 10 s; refuses if the note changed
- [ ] Real-iPad check: Claude app appears in the Share sheet; long text through the Share sheet; pasting a long reply

## Milestone 9: iPad and PWA experience
Design: `docs/superpowers/specs/2026-12-15-ipad-pwa-design.md`.
- [x] Design refresh merged first (PR #1): paper-and-ink palette, serif titles, icon rail, quieter chrome
- [x] Blocked storage: the temporary-vault banner has **How to fix**; the steps match the cause (update iPadOS / open in its own tab / Private Browsing, Block All Cookies, Lockdown Mode) and show Safari's reason (e2e, storage forced to refuse)
- [x] Install guide: "Install on Home Screen" row in a Safari tab on iPad/iPhone when storage works; three steps; "Don't show again" remembered; always available from Settings → This device (e2e)
- [x] Home Screen polish: theme colour per light/dark, manifest colours, inline launch background (no white flash), no rubber-band page scroll, no long-press callouts or text selection on app chrome; service-worker cache bumped to v2
- [-] Launch images (`apple-touch-startup-image`): one PNG per device and orientation; the background colour covers it
- [x] Split View / Slide Over: screenshots at 320, 375, 507, 678, 694, 981 px and portrait 834 × 1194; narrow widths now use 20 px note margins and a smaller title
- [x] File tree keyboard navigation (tree pattern, roving tabindex): ↑/↓, →/←, Home/End, Enter (e2e)
- [x] ⌥⌘N and ⌥⌘O as alternates to ⌘N / ⌘O, which Safari tabs may keep; matched on the physical key because ⌥ changes the character (unit + e2e)
- [x] Scribble: the editor is a plain textarea, which Scribble supports natively (no change)
- [x] E2E in WebKit now runs in GitHub Actions on every pull request (`.github/workflows/ci.yml`)
- [!] Real-device test pass: install flow and icon, standalone status bar colours, Split View sizes, Scribble in the editor, ⌘N / ⌥⌘N in Safari vs the installed app

## Milestone 10: Security, quality, release preparation
Threat model: `docs/SECURITY.md`. Release checklist and performance budget: `docs/RELEASE.md`.
- [x] CSP review (kept; `frame-ancestors` needs an HTTP header when hosted), `npm audit` 0 vulnerabilities, threat model for rendering, import and Ask Claude
- [x] Fixed: a `[[link]]`/`#tag` inside an image's alt text or a link title closed the HTML attribute (unit tests)
- [x] Fixed: zip imports limited to 20,000 files, checked before inflating (unit test)
- [x] Performance budget at 5,000 notes, enforced in `npm run test:perf`; browser measurement `npm run test:perf:browser`
- [x] Opening a 5,000-note vault: 11.2 s → 5.3 s (notes read 16 at a time)
- [x] Accessibility: text contrast ≥ 4.5:1 (faint grey no longer used for text), names on every control, visible focus incl. the editor, rail and tree are single Tab stops with arrow keys (e2e)
- [x] Release checklist; deployment only with approval
- [x] Index cache (decided 2026-12-17, owner asked to proceed without further questions): `.atlas/index-cache.json`, opened at once, rebuilt from the files in the background, edits replayed; never exported. 5,000 notes: 5.3 s → 1.2 s (unit + e2e)
- [x] Fixed: two restores of the same name at once could fail where the Web Locks API is missing; writes now queue within the tab as a fallback (unit test, all 200 unit tests pass)
- [x] CI: GitHub Actions runs audit, build, unit, performance budget and WebKit e2e on every pull request and on main (first WebKit run: 73/73 on rerun)
- [ ] Watch: in WebKit CI, reading a just-renamed note once returned nothing for a moment (rename e2e, 1 of 2 runs; the test now polls). If it shows up again or on the iPad, look at OPFS reads during concurrent writes
- [!] Real-device checks: VoiceOver pass and the iPad list in `docs/RELEASE.md`

## Very long notes (2026-12-23)
The Notion copy added notes of 420,000 and 527,000 characters. Measured with `npm run test:perf:big` (budget in `docs/RELEASE.md`).
- [x] Preview renders a long note a section at a time: the top at once, the rest in 12 ms slices; sections off screen skip layout (`content-visibility`). Split only at headings outside code and comments; notes with reference links or footnotes stay whole. Same HTML as before (unit test). 1.1 s → 0.22 s
- [x] Preview of an unchanged note is reused when switching back from Edit
- [x] Autosave no longer re-indexes the note for search every time: links, tags and headings update at once, the search entry once edits pause (1.5 s) or before a search. Freeze on save 104 → 42 ms (unit test)
- [x] Notes over 50,000 characters are indexed for search by their distinct words (same matches, scores ignore repeats): 75 → ~10 ms per update
- [x] e2e: a 300,000-character note opens, previews in full, saves and is found by search
- [ ] Real-iPad check: open, scroll and edit the NEXUS handover; Preview of it
- [x] Huge notes (≥ 100,000 characters) open in a CodeMirror 6 editor that lays out only the lines on screen (owner chose "only for huge notes", 2026-12-23). Loaded on demand (88 kB gzipped, not in the main bundle; downloaded ahead when the vault has a huge note, so it works offline; falls back to the text box if it cannot load). Normal notes keep the plain text box. NEXUS handover: open in Edit 200 → 95 ms, back from Preview 250 → 110 ms, typing unchanged (17 ms). Paste, drop and the image picker work in both (e2e)

## Folders, images and other agents (2026-12-23)
- [x] Folders: New folder (Files header); a folder's ⋯ (or ⇧F10) adds a note or folder inside, renames or moves it (links from outside updated after confirmation, canvas cards follow, never overwrites), or moves it to the Trash file by file (unit + e2e)
- [x] Preview no longer shows the title twice when the first heading is the title with an emoji in front (notes copied from Notion)
- [x] Images: pick (iPad photo picker), paste or drop into a note; stored in `Attachments/` (never overwriting, up to 25 MB) and linked as `![](/Attachments/name.png)`, which GitHub also shows; `![[name.png]]` embeds work too. Preview loads them from the vault as blob URLs (CSP unchanged); a missing image says so (unit + e2e)
- [x] Images take part in GitHub sync (as bytes, three-way like notes, conflict copies, deletions to the Trash), backups (stored uncompressed, verified by SHA-256 of the bytes) and import; storage moves are byte-safe
- [x] `AGENTS.md` for ChatGPT/Codex, Antigravity and Cursor, created on connect beside `CLAUDE.md`; added to the owner's vault
- [x] Hosting prepared: `public/_headers` (CSP with `frame-ancestors 'none'` and the other headers; unit test keeps it equal to the meta CSP) and Cloudflare Pages steps in `docs/RELEASE.md`. Not set up: needs the owner's account and approval
- [x] Canvas note cards and text cards show images (shared `useVaultImages` hook with Preview; e2e)
- [ ] Owner: in ChatGPT, Settings → Plugins → GitHub, give access to `Atlas-vault`; in Antigravity, open a clone of `Atlas-vault` as the workspace

## Fixes (2026-12-23)
- [x] Quick switcher: a list redrawn under a resting pointer took the highlight from the best match, so Enter could open or create the wrong note (failed every time in Chromium, now and then in WebKit). Rows now follow pointer movement only

## Deferred (after MVP)
- Plugins, publishing, collaboration, native iCloud sync, version history

## After Milestone 10: Claude's second brain (2026-12-18)
- [x] GitHub sync (owner approved): vault ↔ private repository via the Git Data API; three-way merge with conflict copies; remote deletions to the Trash; batched commits; refuses public repos; syncs on open, on leaving, every minute while visible, and on Sync now (unit + e2e with a fake GitHub)
- [x] `CLAUDE.md` with conventions for Claude (notes in `Claude/`, never delete, never touch `.atlas/`), created on first connect
- [x] Owner created `Rekase27/Atlas-vault` and the token and connected (2026-12-22)
- [x] Sync reads only files whose size or time changed, and lists the repository only when its branch moved: done 2026-12-28
