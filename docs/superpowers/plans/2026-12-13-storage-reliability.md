# Storage Reliability and Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the following to ATLAS:
- vault export (a verified zip) and merge-import;
- a backup reminder;
- a trash browser with restore and permanent delete;
- a read-only vault check;
- storage-quota warnings and a clear "storage full" save failure.

**Architecture:**
- Pure logic lives in `src/backup/`, `src/vault/trash.ts`, `src/vault/check.ts` and `src/storage/quota.ts`. All of it is
  unit-tested against `MemoryStorage`.
- The `Vault` gains trash methods and a public `availablePath`.
- One new adapter primitive is added: `removeEmptyDir`.
- The UI is new dialogs and sections (Settings → Backup and Check vault; a Trash dialog; an import preview dialog), plus a
  sidebar footer for notices. `App.tsx` wires them in.
- Zip encoding is done by `fflate`.

**Tech Stack:** TypeScript strict, React 19, Vite 8, Vitest 5, Playwright WebKit (iPad Pro 11), fflate 0.8.x.

**Spec:** `docs/superpowers/specs/2026-12-13-storage-reliability-design.md`

## Global Constraints

- **No commits during execution.**
  - The user's standing rule is no commit, push or publish without explicit approval. Work on branch
    `storage-reliability`.
  - At the end, report and ask before committing. The ledger records "no commits" for each task, and `task-done` uses
    BASE..HEAD of an uncommitted tree; this is ruled acceptable.
- **New dependency:** `fflate` ^0.8.4 (MIT), and no other. Import only named functions (`zipSync`, `unzipSync`,
  `strToU8`, `strFromU8`). Report the bundle size it adds.
- **No file is ever overwritten by import, restore or check:**
  - writes go through `Vault.create` / `Vault.createCanvas` or `storage.move` (which throws `FileExistsError`);
  - the check never writes.
- **Permanent deletion happens only from the Trash dialog, after a confirmation that names what is deleted.** Only
  paths inside `.trash/` can be deleted.
- **Never claim that data is synced, in iCloud, or "safe".** Use the copy exactly as given in the tasks.
- **Import limits:** the zip at most 200 MB (`200 * 1024 * 1024`); total unpacked at most 500 MB; each entry at most
  20 MB.
- **Thresholds:**
  - Reminder after 7 days (`7 * 86400000` ms), dismissible for 24 hours.
  - Storage notice at 0.80 or more of quota; urgent at 0.95 or more.
  - Storage is checked at most every 10 minutes while in use.
- **localStorage keys:** `atlas.backup.lastExport` (JSON `{at, files, bytes}`), `atlas.backup.lastChange` (an epoch ms
  string) and `atlas.backup.dismissedUntil` (an epoch ms string).
- **Export file name:** `ATLAS-YYYY-MM-DD.zip`, using the local date.
- **Manifest:**
  - Path `.atlas/export.json`.
  - Shape `{ format: "atlas-export", version: 1, exportedAt: ISO string, app: string, files: [{ path, size, sha256 }] }`,
    where `size` is in UTF-8 bytes.
- **Copy names:**
  - Import: `Name (imported YYYY-MM-DD).md`. Restore: `Name (restored).md`.
  - Both use the existing numbering of `freePath` (`… 2`, `… 3`).
- Real-iPad behaviour (the Share sheet, the Files picker, quota) is documented as **not verified**.

## Review Focus

1. **Zip paths written on other systems:**
   - backslashes, `C:` drive prefixes and `..` segments must be reported as unsafe and never written;
   - macOS zips store decomposed (NFD) names, which must match existing NFC notes.

   Pinned in Task 3.
2. **A UTF-8 byte-order mark (BOM) at the start of an imported file must not make an otherwise-identical note count
   as "differs".** The vault reads files with BOM stripping. Pinned in Task 3.
3. **A write fails part-way through an import** (storage full). The import must stop, report exactly which files were
   written, and leave the remaining existing files untouched. Pinned in Task 3.
4. **An empty vault must export to a valid zip** (manifest only), and importing that zip must give "nothing to
   import" rather than an error. Pinned in Tasks 2 and 3.
5. **Restore cases:**
   - Restoring an item trashed twice on the same second (the `(dup)` copy) works.
   - Restoring a canvas puts it back under `.atlas/canvas/`, not among the notes.

   Pinned in Task 1.

---

### Task 1: Trash in the Vault, plus the `removeEmptyDir` primitive

**Files:**
- Modify: `src/storage/types.ts`, `src/storage/memory.ts`, `src/storage/opfs.ts`, `src/vault/vault.ts`
- Create: `src/vault/trash.ts`
- Test: `tests/unit/trash.test.ts` (new); extend `tests/unit/memory-storage.test.ts`

**Interfaces:**
- Produces:
  - `StorageAdapter.removeEmptyDir(path: string): Promise<void>`. It throws `Error('Directory not empty: …')` if the
    directory has children, and `FileNotFoundError` if it is missing.
  - `MemoryStorage` tracks directories only implicitly. Its `removeEmptyDir` succeeds when no file lies under the
    prefix, and throws when one does.
  - `parseTrashPath(p: string): { stamp: string; trashedAt: Date; original: string } | null`, in
    `src/vault/trash.ts`:
    - `p` has the form `.trash/YYYY-MM-DD_HHMMSS/<original>`;
    - it returns null for anything else;
    - `trashedAt` uses local time.
  - `interface TrashItem { trashPath: string; original: string; trashedAt: Date; kind: 'note' | 'canvas'; size: number }`.
  - `Vault.availablePath(path: string, label: string): Promise<string>`. This is today's private `freePath`, renamed
    and made public. Callers are updated.
  - `Vault.listTrash(): Promise<TrashItem[]>`, newest first.
  - `Vault.restoreFromTrash(trashPath: string): Promise<string>`. It returns the restored path.
  - `Vault.deleteFromTrash(trashPath: string): Promise<void>`.
  - `Vault.emptyTrash(): Promise<number>`. It returns the number of files deleted.

- [ ] **Step 1: Write failing tests** in `tests/unit/trash.test.ts`, using `new Vault(new MemoryStorage(), fixedClock)`:
  - `parseTrashPath('.trash/2026-12-13_101500/Projects/A.md')` gives
    `{ stamp: '2026-12-13_101500', original: 'Projects/A.md' }`, with `trashedAt` equal to local 2026-12-13 10:15:00.
    `parseTrashPath('Projects/A.md')` and `parseTrashPath('.trash/bad/A.md')` give `null`.
  - `listTrash` after trashing `A.md` and the canvas `.atlas/canvas/Board.canvas`: 2 items, with kinds
    `note`/`canvas`, original paths, and `size` equal to the UTF-8 length.
  - `restoreFromTrash` puts `Projects/A.md` back with identical content, and the trash item is gone.
  - Restoring when `Projects/A.md` exists again gives `Projects/A (restored).md`, and the existing file is unchanged.
  - Restoring a canvas returns `.atlas/canvas/Board.canvas`.
  - Trashing `A.md` twice in the same second, then restoring both, gives `A.md` and `A (dup) (restored).md`. Simpler
    is fine: assert that the second restore gives a path that existed in neither place before, and that both contents
    survive.
  - `deleteFromTrash('Projects/A.md')` (a path outside `.trash`) rejects, and the note still exists.
  - `emptyTrash` with 3 items returns 3. Afterwards `storage.list('.trash')` contains no files. Notes outside the trash
    are untouched.
  - `MemoryStorage.removeEmptyDir('x')` throws when `x/a.md` exists and succeeds after it is removed.
- [ ] **Step 2: Run** `npx vitest run tests/unit/trash.test.ts tests/unit/memory-storage.test.ts`.
  Expected: FAIL (parseTrashPath, availablePath and the trash methods are not defined).
- [ ] **Step 3: Implement.**
  - **OPFS `removeEmptyDir`:** get the parent handle, check that the child directory has no entries, then call
    `removeEntry(name)` without `recursive`.
  - **Trash checks:** every Vault trash method checks `parseTrashPath(p) !== null`, and throws otherwise.
  - **`emptyTrash`:** remove the files, then the directories under `.trash`, deepest first, with `removeEmptyDir`.
    Ignore "not empty" errors on the top `.trash`.
  - **Restore:** the target is `original`. If it exists (comparing case-insensitively against `storage.list()`), use
    `availablePath(original, 'restored')`. Then `storage.move`, then remove trash directories that are now empty.
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass, with no regressions in `vault.test.ts`.

### Task 2: Zip helpers and building the export

**Files:**
- Modify: `package.json` (add `fflate`), `vite.config.ts` (add `define: { __APP_VERSION__: JSON.stringify(<package.json version>) }`)
- Create: `src/env.d.ts` (`declare const __APP_VERSION__: string;`), `src/backup/zip.ts`, `src/backup/export.ts`
- Test: `tests/unit/backup-export.test.ts`

**Interfaces:**
- Consumes: `Vault.listNotes`, `Vault.listCanvases`, `Vault.read`/`readCanvas`, `sha256` from `src/storage/hash.ts`.
- Produces:
  - `interface ExportManifest { format: 'atlas-export'; version: 1; exportedAt: string; app: string; files: { path: string; size: number; sha256: string }[] }`
  - `MANIFEST_PATH = '.atlas/export.json'`
  - `exportFileName(now: Date): string`. For example, `ATLAS-2026-12-13.zip`.
  - `buildExport(vault: Vault, now: Date, app: string): Promise<{ bytes: Uint8Array; fileName: string; manifest: ExportManifest }>`.
    It verifies before returning, and throws `ExportVerificationError(path)` on a mismatch.
  - `verifyExport(bytes: Uint8Array, manifest: ExportManifest): string | null`. It returns the first failing path, or
    null.
  - `zipFiles(files: Record<string, string>): Uint8Array`, in `src/backup/zip.ts`. It encodes UTF-8 and uses DEFLATE
    level 6.

- [ ] **Step 1: Write failing tests:**
  - A vault with `A.md`, `Projects/B.md` (content with `\r\n` and `é`), the canvas `.atlas/canvas/C.canvas` and a
    trashed `.trash/…/D.md`:
    - the export zip (read back with `unzipSync`) has exactly `A.md`, `Projects/B.md`, `.atlas/canvas/C.canvas` and
      `.atlas/export.json`;
    - the contents are byte-identical;
    - the manifest lists 3 files with the correct `sha256`;
    - there is no `.trash` entry.
  - `exportFileName(new Date(2026, 11, 3))` is `'ATLAS-2026-12-03.zip'`.
  - `verifyExport(bytes, manifest)` returns null for a good zip. If the manifest's `sha256` for `A.md` is tampered
    with, it returns `'A.md'`. If an entry is missing, it returns that path.
  - An empty vault exports to a zip containing only `.atlas/export.json`, with `files: []`.
- [ ] **Step 2: Run** `npm install fflate@^0.8.4`, then `npx vitest run tests/unit/backup-export.test.ts`.
  Expected: FAIL (the modules are missing).
- [ ] **Step 3: Implement** `zip.ts` and `export.ts` with the signatures above, and the `__APP_VERSION__` define.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected: PASS.

### Task 3: Import plan and apply (merge)

**Files:**
- Create: `src/backup/import.ts`
- Modify: `src/backup/zip.ts` (add a reader)
- Test: `tests/unit/backup-import.test.ts`

**Interfaces:**
- Consumes: `zipFiles` and `MANIFEST_PATH` (Task 2), `Vault.availablePath` (Task 1), `normalizePath`, `isReserved`,
  `parseCanvas`, `sha256`.
- Produces:
  - `LIMITS = { zipBytes: 200 * 1024 * 1024, totalBytes: 500 * 1024 * 1024, fileBytes: 20 * 1024 * 1024 }`
  - `class ImportLimitError extends Error`, with copy naming the limit, e.g.
    "This zip is larger than 200 MB, which is more than ATLAS can import at once."
  - `readZip(bytes: Uint8Array, limits = LIMITS): { name: string; data: Uint8Array }[]`, in `zip.ts`. It uses the
    `unzipSync` `filter` to total `originalSize` and throw `ImportLimitError` before inflating. It re-checks the actual
    sizes afterwards.
  - Types:
    ```ts
    type ImportEntryStatus = 'new' | 'identical' | 'differs';
    interface ImportEntry { path: string; kind: 'note' | 'canvas'; status: ImportEntryStatus; content: string; copyPath?: string }
    interface ImportSkip { name: string; reason: 'unsafe path' | 'not a note or canvas' | 'not text' | 'damaged canvas' }
    interface ImportPlan { entries: ImportEntry[]; skipped: ImportSkip[]; exportedAt: string | null }
    interface ImportResult { written: string[]; copies: string[]; failed: { path: string; error: string } | null }
    ```
  - `planImport(vault: Vault, bytes: Uint8Array, now: Date): Promise<ImportPlan>`. It writes nothing. `copyPath` is
    computed only for `differs` entries, with the label `imported YYYY-MM-DD`.
  - `applyImport(vault: Vault, plan: ImportPlan, onProgress?: (done: number, total: number) => void): Promise<ImportResult>`.
    It writes `new` and `differs` entries in order and stops at the first failure.

- [ ] **Step 1: Write failing tests.** Build zips in the tests with `fflate.zipSync`. Cases:
  - **Merge outcomes.** The vault has `A.md` = "a" and `B.md` = "b"; the zip has `A.md` = "a", `B.md` = "B2" and
    `C.md` = "c". The plan statuses are identical/differs/new, and `B.md`'s `copyPath` is
    `'B (imported 2026-12-13).md'`. After `applyImport`: `B.md` is still "b", the copy is "B2", `C.md` is "c", and
    `written` holds 2 entries.
  - **Case-insensitive match.** The vault has `Note.md`; the zip has `note.md` with different content. The status is
    `differs`, and the copy is based on the zip's name. No `note.md` is created.
  - **NFD names.** A zip entry `Cafe\u0301.md` against an existing NFC `Café.md` with the same content is `identical`.
  - **BOM.** A zip entry `A.md` = `"\uFEFFa"` against the vault's `A.md` = "a" is `identical`.
  - **One top-level folder.** A zip with `MyVault/A.md` and `MyVault/Sub/B.md` plans `A.md` and `Sub/B.md`.
    `__MACOSX/…` and `.DS_Store` are ignored silently: they appear in neither list.
  - **Unsafe paths.** `../evil.md`, `/abs.md`, `C:\x.md` and `a\\b.md` are skipped with `unsafe path`.
    `.trash/2026-01-01_000000/x.md` and `.atlas/other.json` are skipped with `not a note or canvas`. So is
    `photo.png`. Nothing is written for any of them.
  - **Content checks.** A canvas under `.atlas/canvas/X.canvas` that is invalid JSON is skipped with
    `damaged canvas`. Invalid UTF-8 bytes `[0xff, 0xfe, 0x00]` in `x.md` are skipped with `not text`.
  - **The manifest** is not an entry, and `exportedAt` is read from it.
  - **A race.** After planning, `C.md` is created in the vault before `applyImport`. That entry is written as a copy
    instead; the existing `C.md` is unchanged.
  - **A partial failure.** A storage wrapper whose `writeText` throws `DOMException('full', 'QuotaExceededError')` on
    the 2nd write gives a result with `written.length === 1` and `failed.path` set. The existing files are unchanged.
  - **Limits.** With a test `limits` of `{ zipBytes: 1000, totalBytes: 50, fileBytes: 40 }`, a 60-byte entry throws
    `ImportLimitError`.
  - **An empty export.** Importing the zip produced by `buildExport` on an empty vault plans 0 entries.
  - **Round trip.** Export vault X, then import into an empty vault Y: Y's files are identical to X's.
- [ ] **Step 2: Run** `npx vitest run tests/unit/backup-import.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Decode text with `new TextDecoder('utf-8', { fatal: true })` (default BOM stripping), wrapped in try/catch.
  - Strip the top-level folder only when every entry that wasn't silently ignored shares the same first segment, and
    there is at least one such entry.
  - Before using a name: reject it if it contains `\` or starts with `/`, then call `normalizePath` (which also does
    NFC) inside a try/catch.
  - Accept `.md` that is not `isReserved`, and `.canvas` directly under `.atlas/canvas/`.
  - Match case-insensitively against a lowercase map built from `storage.list()`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.

### Task 4: Vault check (read-only)

**Files:**
- Create: `src/vault/check.ts`
- Test: `tests/unit/vault-check.test.ts`

**Interfaces:**
- Consumes: `Vault`, `NoteIndex.build` / `outgoing` / `relationsFrom`, `parseFrontmatter` + `splitFrontmatter`,
  `parseCanvas`.
- Produces:
  ```ts
  type CheckKind = 'unreadable' | 'damaged-canvas' | 'missing-card-note' | 'frontmatter' | 'broken-link' | 'copy' | 'unknown-file';
  interface CheckFinding { kind: CheckKind; path: string; detail: string }
  interface CheckReport { notes: number; canvases: number; findings: CheckFinding[] }
  checkVault(vault: Vault): Promise<CheckReport>
  CHECK_TITLES: Record<CheckKind, string>
  ```
  The titles are exactly:
  - "Files that can't be read"
  - "Damaged canvases"
  - "Canvas cards pointing to missing notes"
  - "Notes with frontmatter ATLAS can't read"
  - "Links to notes that don't exist"
  - "Conflict, imported and restored copies"
  - "Files ATLAS doesn't show"

- [ ] **Step 1: Write failing tests** with one fixture vault containing one example of each kind:
  - a canvas `{bad`;
  - a canvas file card for `Gone.md`;
  - a note with the frontmatter line `key value` (no colon);
  - a note with `[[Nowhere]]` and `related: [[AlsoNowhere]]` (2 findings, `detail` naming the target);
  - `X (conflict 2026-12-13 101500).md`, `Y (imported 2026-12-13).md` and `Z (restored).md` (3 `copy` findings);
  - `photo.png` (`unknown-file`).

  An unreadable file comes from a wrapper whose `readText` throws for `Bad.md`.

  Assertions:
  - each finding's kind and path are as expected;
  - `notes` and `canvases` counts are correct;
  - **no writes:** a wrapper counts `writeText`/`move`/`removeFile` calls, and the count is 0;
  - a clean vault gives `findings: []`;
  - `.trash` and `.atlas/export.json` produce no findings.
- [ ] **Step 2: Run** `npx vitest run tests/unit/vault-check.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The copy pattern is `/ \((conflict [^)]*|imported [^)]*|restored[^)]*)\)\.(md|canvas)$/`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.

### Task 5: Reminder and quota logic; autosave error hook

**Files:**
- Create: `src/backup/reminder.ts`, `src/storage/quota.ts`
- Modify: `src/app/useAutosave.ts`
- Test: `tests/unit/reminder-quota.test.ts`

**Interfaces:**
- Produces:
  - `reminder.ts`:
    - `interface BackupState { lastExport: { at: number; files: number; bytes: number } | null; lastChange: number | null; dismissedUntil: number | null }`
    - `readBackupState(storage: Storage = localStorage): BackupState`
    - `recordExport(info, storage?)`, `recordChange(now: number, storage?)`, `dismissReminder(now: number, storage?)`.
      Dismissing sets `now + 86400000`.
    - `reminderDays(state: BackupState, now: number, noteCount: number): number | null`. It returns the number of whole
      days since the last export when a reminder should show, `0` for "never exported" when it should show, and `null`
      otherwise.
    - `relativeDays(at: number, now: number): string`, which gives "today", "1 day ago" or "N days ago".
  - `quota.ts`:
    - `storageLevel(usage: number, quota: number): 'ok' | 'high' | 'critical'`, with high at 0.80 or more and critical
      at 0.95 or more. A `quota <= 0` gives `'ok'`.
    - `isQuotaError(e: unknown): boolean`. True for `name === 'QuotaExceededError'`, and for a `DOMException` with
      `code === 22`.
    - `STORAGE_OK_EVENT = 'atlas:storage-ok'`
  - `useAutosave` option `onError?: (path: string, error: unknown) => void`, called in the catch block. The hook also
    listens for `window` `STORAGE_OK_EVENT` and calls `flush()` when its status is `'error'`.

- [ ] **Step 1: Write failing tests** using a `Map`-backed `Storage` stub:
  - Never exported, 0 notes: `null`. Never exported, with notes and a change: `0`.
  - Exported 9 days ago, change after the export: `9`. Exported 9 days ago, no change since: `null`.
  - Exported 3 days ago: `null`.
  - Dismissed until the future: `null`. After the dismissal expires: the reminder shows again.
  - `storageLevel(79, 100)` is `'ok'`, `(80, 100)` is `'high'`, `(95, 100)` is `'critical'`, and `(5, 0)` is `'ok'`.
  - `isQuotaError(new DOMException('x', 'QuotaExceededError'))` is true; `isQuotaError(new Error('x'))` is false.
  - `relativeDays` gives "today", "1 day ago" and "9 days ago".
- [ ] **Step 2: Run** `npx vitest run tests/unit/reminder-quota.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the modules and the `useAutosave` changes. Hook behaviour is covered by e2e in Task 8.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck`. Expected: PASS.

### Task 6: Backup UI (export, import preview, reminder)

**Files:**
- Create: `src/backup/deliver.ts`, `src/ui/BackupSection.tsx`, `src/ui/ImportDialog.tsx`, `src/ui/SidebarFooter.tsx`
- Modify: `src/ui/SettingsPanel.tsx` (render `BackupSection` first), `src/App.tsx`, `src/styles.css`
- Test: `tests/e2e/backup.spec.ts`

**Interfaces:**
- Consumes: Tasks 2, 3 and 5.
- Produces:
  - `deliverFile(bytes: Uint8Array, fileName: string): Promise<'shared' | 'downloaded' | 'cancelled'>`.
    - If `navigator.canShare?.({ files: [file] })`, it uses `navigator.share`. An `AbortError` means `'cancelled'`.
    - Otherwise it uses an `<a download>` link with an object URL, revoked after 1 s.
    - The MIME type is `application/zip`.
  - `SidebarFooter` props:
    `{ trashCount: number; reminder: number | null; storage: 'ok' | 'high' | 'critical'; storagePct: number | null; onExport(); onDismissReminder(); onOpenTrash(); onOpenSettings() }`.
    The Trash button and storage props are used in Tasks 7 and 8; render them now and wire them later.
  - `App` records `recordChange(Date.now())` in `onSaved`, and in the canvas save path. After a successful import it
    runs `reload()`, `rebuildIndex()` and `refreshCanvases()`.

**Exact copy:**
- **Settings section heading:** "Backup".
  - Status line: "Last export: {relativeDays} ({files} notes and canvases, {size})", or "Never exported".
  - Buttons: "Export vault…" and "Import from zip…".
- **Risk sentence,** shown when `persisted === false && !standalone`: "Safari may clear data for websites you don't use
  for a while. Add ATLAS to your Home Screen and export regularly — an export saved in Files is your only copy outside
  this device."
- **Export errors:** "Export failed: {path} did not match after zipping. No file was saved." (verification), and
  "Export failed: {message}". Toast on success: "Exported {files} files". Nothing is recorded on `'cancelled'`.
- **Import dialog title:** "Import {fileName}". Subtitle when `exportedAt` is set: "Exported from ATLAS on {local date}".
  - Group rows: "{n} new — will be added", "{n} identical — skipped", "{n} differ from yours — yours kept; imported copy
    saved alongside", "{n} not imported". Each group is a `<details>` listing its paths and reasons.
  - Buttons: "Cancel" and "Import {n} files". The import button is disabled when n = 0. In that case the dialog shows
    "Nothing to import — everything in this zip is already in your vault."
  - Progress text: "Importing {done} of {total}…".
  - Toast: "Imported {written} files ({copies} saved as copies)". The bracket is omitted when there are 0 copies.
  - Partial-failure banner: "Import stopped at “{path}”: {error}. {written} files were added before that; nothing
    existing was changed."
- **Reminder in the footer:** "Not backed up for {n} days" (or "Never backed up"), with buttons "Export" and "Dismiss".
  It shows only when `reminderDays !== null`.

- [ ] **Step 1: Write failing e2e tests** in `tests/e2e/backup.spec.ts`, using `withPersistentContext` and the note
  helper pattern from `graph.spec.ts`:
  - **Export round trip.**
    - Create notes "Alpha" (body `[[Beta]]`) and "Beta" and a canvas "Board". In Settings, click "Export vault…".
    - Await `page.waitForEvent('download')`. The file name matches `/^ATLAS-\d{4}-\d{2}-\d{2}\.zip$/`.
    - Unzip in node: entries `Alpha.md`, `Beta.md`, `.atlas/canvas/Board.canvas` and `.atlas/export.json`.
    - Settings now shows "Last export: today".
  - **Import merge.**
    - Vault: `Alpha.md` = "one". Crafted zip: `Alpha.md` = "two", `Gamma.md` = "g", `../x.md`.
    - Pick "Import from zip…" → `setInputFiles({ name: 'b.zip', mimeType: 'application/zip', buffer })`.
    - The dialog shows "1 new", "1 differ" and "1 not imported".
    - Click "Import 2 files". The toast reads "Imported 2 files (1 saved as copies)".
    - `readVaultFile(page, 'Alpha.md')` is "one". `'Alpha (imported <today>).md'` is "two". `Gamma.md` is "g", and
      Gamma appears in the file tree.
  - **Share path.** `addInitScript` stubs `navigator.canShare = () => true` and
    `navigator.share = async () => { window.__shared = true }`. After the export, `window.__shared` is true and no
    download event fires.
  - **Reminder.**
    - `addInitScript` sets `atlas.backup.lastExport` to 9 days ago and `atlas.backup.lastChange` to now, with one note.
    - The footer shows "Not backed up for 9 days". "Dismiss" hides it, and a reload keeps it hidden.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/backup.spec.ts`. Expected: FAIL (no "Export vault…" button).
- [ ] **Step 3: Implement** the components and wiring. Add `'import'` to `DialogName`. Build `ImportDialog` with
  `Dialog`; the file input is visually hidden and labelled "Choose zip file".
- [ ] **Step 4: Run** `npx playwright test tests/e2e/backup.spec.ts && npx vitest run`. Expected: PASS.

### Task 7: Trash dialog

**Files:**
- Create: `src/ui/TrashDialog.tsx`
- Modify: `src/App.tsx` (add `DialogName` `'trash-browser'`; keep the trash count in state, refreshed after trash,
  restore, delete and import), `src/ui/SidebarFooter.tsx`, `src/ui/SettingsPanel.tsx` (an "Open Trash" link button),
  `src/styles.css`
- Test: `tests/e2e/trash.spec.ts`

**Interfaces:**
- Consumes: the `Vault.listTrash` / `restoreFromTrash` / `deleteFromTrash` / `emptyTrash` methods and `TrashItem`
  (Task 1).
- Produces: `TrashDialog` props
  `{ open: boolean; vault: Vault; onClose(): void; onChanged(restoredPath?: string): void; onOpen(path: string): void }`.

**Exact copy:**
- **Footer button:** "Trash ({n})".
- **Dialog title:** "Trash".
  - Total line: "{n} items · {size}". Empty state: "Trash is empty."
  - Groups are headed by local date. Each row shows the name, folder (or "Canvas"), time and size.
- **Preview:**
  - Notes: the first 2,000 characters in a `<pre>`.
  - Canvases: "Canvas with {cards} cards".
- **Row buttons:** "Restore" and "Delete forever". Footer button: "Empty Trash".
- **Confirmations,** using `ConfirmDialog` with `destructive` (Cancel already has `autoFocus`):
  - "Delete “{name}” forever? This can't be undone." Confirm label: "Delete forever".
  - "Permanently delete {n} items ({size})? This can't be undone." Confirm label: "Empty Trash".
- **Toasts:**
  - After a restore: "Restored to {path}", with the restored note opened via `onOpen` when it is a note.
  - Otherwise: "Deleted forever" and "Trash emptied".

- [ ] **Step 1: Write failing e2e tests:**
  - **Restore with a collision.** Create note "Idea", move it to Trash, then create a new note "Idea". Open Trash: one
    row "Idea". Click "Restore". The toast reads "Restored to Idea (restored).md", and both files exist with their own
    contents.
  - **Delete one.**
    - Trash "Temp". "Delete forever" opens the confirmation; "Cancel" keeps it.
    - Confirm. The row is gone, and no `.trash` file holds Temp's content. Check by listing OPFS `.trash` in
      `page.evaluate`.
  - **Empty.** Trash 2 notes. The footer reads "Trash (2)". "Empty Trash" asks to confirm "Permanently delete 2
    items". After confirming, "Trash is empty." shows and the footer reads "Trash (0)".
- [ ] **Step 2: Run** `npx playwright test tests/e2e/trash.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx playwright test tests/e2e/trash.spec.ts && npx vitest run`. Expected: PASS.

### Task 8: Vault check UI, storage warnings, storage-full save banner

**Files:**
- Create: `src/ui/VaultCheckSection.tsx`, `src/app/useStorageMonitor.ts`
- Modify: `src/ui/SettingsPanel.tsx` (place "Check vault" next to "Rebuild index"; add the percentage and the trash
  size), `src/ui/Editor.tsx` and `src/ui/canvas/CanvasView.tsx` (pass `onError`), `src/App.tsx`, `src/styles.css`
- Test: `tests/e2e/recovery.spec.ts`

**Interfaces:**
- Consumes: `checkVault` and `CHECK_TITLES` (Task 4); `storageLevel`, `isQuotaError` and `STORAGE_OK_EVENT` (Task 5);
  the `useAutosave` `onError` hook.
- Produces:
  - `useStorageMonitor(): { level: 'ok' | 'high' | 'critical'; pct: number | null; check(): Promise<void> }`.
    - It checks on mount, and when `check()` is called (after an import or restore).
    - On `visibilitychange` to visible, it re-checks if the last check was more than 600000 ms ago, and also on a
      600000 ms interval.
    - It dispatches `STORAGE_OK_EVENT` after any estimate below 0.95.
  - `Editor`/`NotePane` and `CanvasView` accept `onSaveError(path, error)` and pass it to `useAutosave`.

**Exact copy:**
- **Check button:** "Check vault". While running: "Checking…".
  - Clean result: "No problems found in {notes} notes and {canvases} canvases."
  - Otherwise: one `<details>` per kind, with the `CHECK_TITLES` title and a count. Each item is a button that opens the
    note or canvas and closes Settings, showing the path and detail.
  - Footnote: "The check only reads your files. It never changes them."
- **Storage notice:**
  - High: "Storage about {pct}% full".
  - Critical: "Storage about {pct}% full — export a backup and empty the Trash", with the class `urgent`.
- **Save-failure banner,** with `data-testid="save-failure-banner"`:
  - When `isQuotaError`: "Couldn't save — storage is full. Your text is still here; export a backup or empty the
    Trash, then it will save again."
  - Otherwise: "Couldn't save “{title}”: {message}. Your text is still here."
  - The banner clears on the next successful save of that path.

- [ ] **Step 1: Write failing e2e tests:**
  - **Vault check.**
    - Seed with `writeVaultFile`: `Broken.canvas` under `.atlas/canvas/` containing `{bad`, `Note.md` with
      `[[Nowhere]]`, and `X (conflict 2026-12-13 101500).md`. Reload.
    - Settings → "Check vault". The result shows "Damaged canvases (1)", "Links to notes that don't exist (1)" and
      "Conflict, imported and restored copies (1)".
    - Clicking the Nowhere item opens note "Note".
    - The vault files are byte-identical before and after.
  - **Quota warning.** `addInitScript` overrides `navigator.storage.estimate` to resolve
    `{usage: 96, quota: 100}`. The footer shows "Storage about 96% full — export a backup and empty the Trash".
  - **Storage full on save.**
    - `addInitScript` wraps `FileSystemWritableFileStream.prototype.write` to throw
      `new DOMException('full', 'QuotaExceededError')` while `window.__failWrites` is true.
    - Create a note, set `__failWrites = true`, and type "kept text". The banner shows "Couldn't save — storage is
      full", and the editor still contains "kept text".
    - Set `__failWrites = false` and dispatch `atlas:storage-ok`. The save status becomes "Saved", the banner is gone,
      and `readVaultFile` contains "kept text".
- [ ] **Step 2: Run** `npx playwright test tests/e2e/recovery.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx playwright test tests/e2e/recovery.spec.ts && npx vitest run`. Expected: PASS.

### Task 9: Performance, docs and the full suite

**Files:**
- Modify: `tests/unit/index.perf.test.ts` (export and import timings on the existing 2,000-note fixture),
  `docs/ARCHITECTURE.md`, `docs/BACKLOG.md`

- [ ] **Step 1: Add perf cases.**
  - Time `buildExport`, then `planImport` of that zip into an empty vault, then `applyImport`.
  - Assert each takes under 5000 ms, and log the times.
- [ ] **Step 2: Run** `npm run test:perf`. Expected: PASS. Record the times.
- [ ] **Step 3: Update the docs.**
  - **`ARCHITECTURE.md`:** add a section "Storage reliability (Milestone 7, `src/backup/`, `src/vault/trash.ts`,
    `src/vault/check.ts`)". It covers the export format and manifest, the merge rules, the import limits, the trash
    layout and the `removeEmptyDir` primitive, the check's read-only guarantee, the quota levels, and a "Not verified
    on a real iPad" list (Share sheet → Files, Files picker, Home Screen vs Safari, real quota).
  - **`BACKLOG.md` Milestone 7:**
    - Check the items as delivered.
    - Keep `[-]` for iCloud.
    - Add `[ ]` "Real-iPad check: Share sheet saves the zip to Files; picker imports from Files/iCloud Drive".
    - Close the Milestone 3 `[~]` index-persistence note only if it is still accurate; otherwise leave it.
- [ ] **Step 4: Run the full verification:** `npm run build && npx vitest run && npx playwright test`.
  Expected:
  - the build succeeds;
  - all unit tests pass (107 or more passed, plus the new ones);
  - all e2e tests pass (30 existing plus 10 new).

  Then measure what fflate adds to the bundle: `npx vite build` before and after, or inspect the chunk. Record it in
  the ledger.
- [ ] **Step 5: Report and ask before committing.** Give the files changed, test counts, perf numbers, the bundle
  delta, and the unverified-on-iPad list.
