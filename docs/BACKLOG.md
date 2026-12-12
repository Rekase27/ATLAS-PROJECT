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
- [-] Linting (ESLint): not added, because it is a new dependency that hasn't been approved. Strict `tsc` is the current gate.
- [!] Verification on a real iPad (Safari and Home Screen install): needs your device
- [ ] Older Safari without `createWritable` (pre-26): would need a Worker + sync-access-handle fallback. Decide whether to support it.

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
- [-] Folder create/rename, drag-and-drop in the tree: Milestone 3 (with rename and link updates)
- [-] Tree keyboard navigation with arrow keys: Milestone 9 accessibility pass

## Milestone 3: Markdown note engine
- [ ] Markdown parser (dependency to be proposed), frontmatter, wikilinks `[[...]]`, tags, embeds
- [ ] Editor with autosave via `Vault.save` + conflict UI
- [ ] Note create/rename/move/trash UI; link updates on rename (with confirmation)
- [ ] Rebuildable link index in IndexedDB

## Milestone 4: Search and knowledge navigation
- [ ] Full-text search (dependency to be proposed: MiniSearch), rebuildable
- [ ] Backlinks, unlinked mentions, tag browser, quick switcher

## Milestone 5: Visual canvas
- [ ] `.atlas/canvas/*.json` format (JSON Canvas–style); notes as cards, text cards, groups
- [ ] Pan/zoom/pinch, Apple Pencil-friendly selection, freeform + structured (grid/column) arrangement
- [ ] Canvas edges are visual only and never create semantic relationships unless the user explicitly promotes them

## Milestone 6: Knowledge graph
- [ ] Automatic relationships from links, tags and embeds
- [ ] Manual relationships stored in frontmatter
- [ ] Graph view (layout dependency to be proposed), filters, local graph

## Milestone 7: Local storage reliability and recovery
- [ ] Export vault (zip of .md + .atlas) / import via Files app
- [ ] Trash browser + restore + explicit empty
- [ ] Index rebuild command; integrity scan; storage quota warnings
- [-] iCloud sync: deferred until a native-wrapper spike is approved and tested on devices

## Milestone 8: AI knowledge assistant
- [ ] Provider configuration (user-supplied key; no paid service without approval)
- [ ] Explicit per-request context selection; never the whole vault by default
- [ ] AI edits proposed as diffs; user approval required before modifying notes

## Milestone 9: iPad and PWA experience
- [ ] Install prompt guidance, splash, orientation/multitasking, Pencil and keyboard
- [ ] Real-device test pass

## Milestone 10: Security, quality, release preparation
- [ ] CSP review, dependency audit, threat model (AI and import paths)
- [ ] Accessibility pass, performance budget with large vaults
- [ ] Release checklist (deployment only with approval)

## Deferred (after MVP)
- Plugins, publishing, collaboration, native iCloud sync, version history
