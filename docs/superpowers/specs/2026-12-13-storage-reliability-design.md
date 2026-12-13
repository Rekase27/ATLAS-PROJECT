# Milestone 7: Local storage reliability and recovery — design

Approved 2026-12-13.

## Intent

Make sure nothing written in ATLAS can be lost. Today the whole vault exists in one place: Safari's private
storage (OPFS) on one iPad. Safari can clear that storage (most likely for a site used in a Safari tab rather than
from the Home Screen), and nothing copies it anywhere else. Until iCloud sync is approved and tested on devices,
an export saved to the Files app is the user's only backup. This milestone gives the user that backup, a way back
from it, a trash they can see and undo, a check that tells them when something is wrong, and an early warning
before storage runs out.

How this fits the master plan:
- Markdown stays authoritative. An export is plain `.md` files in their folders, readable by any editor.
- ATLAS stays local-first, with no server and no paid service.
- iCloud sync stays deferred. Nothing in the UI or the docs claims that a backup is synced or that the vault is
  "safe in iCloud".
- The data-integrity rules from Milestone 1 apply here too:
  - Nothing is overwritten.
  - Conflicts produce copies.
  - Deletion goes through the trash.

## Goals

1. **Export the vault.** One action produces `ATLAS-YYYY-MM-DD.zip` containing every note and canvas. The zip is
   checked before it is handed over. On iPad it goes through the Share sheet ("Save to Files").
2. **Import with merge (user's decision).** The user picks a zip from Files. ATLAS shows a preview first, then:
   - adds new files,
   - skips identical ones,
   - keeps the user's version when contents differ, saving the imported one alongside as a copy.

   Nothing in the vault is ever overwritten.
3. **Backup reminder.** The user always sees when they last exported. If they haven't exported for 7 days and
   have edited since, a quiet notice appears.
4. **Trash browser.**
   - See everything in the trash, with its original location and when it was trashed, and preview it.
   - Restore an item to where it was.
   - Delete one item forever, or empty the whole trash. Both need an explicit confirmation.
5. **Vault check (integrity scan).** A read-only report of problems, each one tappable to open the affected
   note or canvas.
6. **Storage warnings.**
   - Warn as storage fills up.
   - Explain the eviction risk when persistent storage isn't granted.
   - Make a "storage full" failure on save unmistakable, and never lose the text in the editor.
7. **Index rebuild.** This already exists in Settings, and it stays there. It is listed here only so the backlog
   item can be closed once it is verified alongside the vault check.

## Non-goals

- iCloud sync, or any automatic or scheduled backup to Files. A web app cannot write to Files without the user
  acting.
- Exporting part of the vault (one folder or a selection), and encrypted or password-protected zips.
- Attachments, images or other file types. Neither export nor import handles them, because ATLAS has no
  attachment design yet.
- Automatic repair of anything the vault check finds.
- Automatically emptying the trash after N days.
- Keeping the search index in IndexedDB. That is still deferred to Milestone 10.

## Anti-goals (failure even if it "works")

- **Import overwrites or changes an existing file.** Merge only ever adds files.
- **Anything is permanently deleted without an explicit, confirmed action** naming what will be deleted.
- **The vault check writes to the vault.** It must not.
- **An export is offered that is incomplete or corrupt.** If verification fails, no file is offered and the user
  is told why.
- **A zip can write outside the vault, into `.trash`, or into ATLAS's own folders** (other than canvas files into
  `.atlas/canvas/`). It must not be able to, whatever paths it contains.
- **Wording suggests data is synced, backed up to the cloud, or safe** when it is only on this device.

## Constraints

- **Platform.** iPad Safari and the Home Screen web app. Only WebKit is tested, in Playwright. Real-device
  behaviour of the Share sheet, downloads and file pickers is **not verified** until checked on an iPad, and the
  docs must say so.
- **New dependency, `fflate` 0.8.x (MIT, no dependencies).** It handles zip writing and reading (DEFLATE).
  - Only `zipSync`/`unzipSync` (or their async forms) are imported, so the bundle keeps only those.
  - Measure the bundle size added and report it.
  - Proposed to the user 2026-12-13 together with the alternative, a hand-written store-only zip.
- **Memory.** Everything happens in memory. Target:
  - a 2,000-note vault (the existing perf fixture) exports and imports in a few seconds in the Codespace;
  - limits as given under Import below.
- All file access goes through `Vault` and `StorageAdapter`. Path checks use the existing `normalizePath`.

## Approaches considered

### Zip handling

1. **`fflate`.** Small, fast and well-tested, with compression. *Chosen.* It needs the dependency approval noted
   above.
2. **Hand-written store-only (uncompressed) zip.** No dependency. The costs:
   - bigger files (Markdown compresses roughly 3×);
   - more code to own;
   - it can't read zips that other tools compress, which almost all do.
3. **JSZip.** Larger (about 100 KB), with a promise-based API but no real advantage here.

### Export shape

1. **Zip mirroring the vault folders.** It opens anywhere, so a user can unzip it into another Markdown editor.
   *Chosen.*
2. **Single JSON or SQLite dump.** Easy to import, but unreadable outside ATLAS. That breaks "Markdown
   authoritative".

### Import conflicts

1. **Merge: add new, skip identical, keep a copy of differing files.** *Chosen by the user.*
2. **Restore only into an empty vault.** Simpler, but awkward in the cases where it matters.

## Decided details

### Export

- **Contents**
  - Every `.md` file outside reserved folders, plus `.atlas/canvas/*.canvas`, at their vault paths.
  - A manifest `.atlas/export.json`:
    `{ format: "atlas-export", version: 1, exportedAt, app version, files: [{ path, size, sha256 }] }`.
  - `.trash` is not included.
- **Verification.** Unzip the produced bytes in memory and check every manifest entry's hash against what was
  read. Any mismatch or read error means no file is offered, and the message names the failing file.
- **Delivery**
  - If `navigator.canShare({ files: [file] })` succeeds, use `navigator.share` (the iPad Share sheet).
  - Otherwise use a `Blob` with an `<a download>` link.
  - If the user cancels the share, nothing is recorded as exported.
- **Last export.** "Last export" is recorded on success: a timestamp, the file count and the size, in
  localStorage `atlas.backup.lastExport`. It belongs to the device, not the vault. If storage is cleared, the vault
  goes with it, and the reminder correctly says "never".
- **Edits since.** Every successful note or canvas save records `atlas.backup.lastChange`.

### Backup reminder

- **The Backup section in Settings** shows "Last export: 3 days ago (412 notes, 1.2 MB)" or "Never exported",
  plus the two buttons.
- **The reminder line.** When `lastChange > lastExport` and the last export is older than 7 days (or there has
  never been one and the vault has at least 1 note), a one-line notice sits in the sidebar footer:
  "Not backed up for 9 days · Export".
  - It is not a dialog.
  - It can be dismissed for 24 hours.
- **Risk note.** When persistent storage isn't granted and ATLAS isn't running from the Home Screen, the Backup
  section explains the risk in one sentence: Safari may clear data for sites that aren't used, so add ATLAS to the
  Home Screen and export regularly.

### Import

- **Picking a file.** "Import from zip…" opens `<input type="file" accept=".zip,application/zip">`.
- **Limits.** The zip must be at most 200 MB; the total unpacked size at most 500 MB; each file at most 20 MB.
  Check the headers before unpacking, to guard against zip bombs. Any limit exceeded means a clear error and
  nothing is written.
- **Which entries count**
  - Ignored silently: `__MACOSX/` and dot-files such as `.DS_Store`.
  - If every remaining entry shares one top-level folder, that folder is stripped.
  - `.atlas/export.json` is used only for information: it shows "Exported from ATLAS on <date>" in the preview.
- **Path rules**
  - Each path goes through `normalizePath`. An invalid path (`..`, absolute, forbidden characters) means the entry
    is listed as *skipped: unsafe path*.
  - Accepted: `.md` outside reserved folders, and `.canvas` files only under `.atlas/canvas/`.
  - Everything else is listed as *ignored: not a note or canvas*. That covers other extensions, `.trash/…` and
    other `.atlas/…` files.
- **Content checks**
  - Text is decoded as UTF-8 in strict mode. Invalid bytes mean *skipped: not text*.
  - Canvas files must parse with the existing canvas parser, or they are listed as *skipped: damaged canvas*.
- **Classification** against the current vault:
  - **new:** no file at that path, comparing case-insensitively, so `note.md` and `Note.md` never coexist.
  - **identical:** same SHA-256 as the existing file.
  - **differs:** the existing file is kept. The imported content is written to
    `Name (imported YYYY-MM-DD).md`, or `… 2` and so on via the existing `freePath`.
- **Preview** (a dialog; nothing is written yet). It shows the counts, an expandable list for every group, and the
  buttons Cancel / "Import N files". Sketch:

  ```
  Import ATLAS-2026-12-10.zip  (exported from ATLAS on 10 Dec 2026)
    12 new notes · 2 new canvases            added
    40 identical                             skipped
     3 differ from yours                     yours kept; imported copy saved alongside
     1 ignored (photo.png) · 0 unsafe
    [Cancel]                        [Import 17 files]
  ```

- **Apply**
  - Writes go through `Vault.create` / `createCanvas`, so overwriting is impossible.
  - If a "new" path appeared since the preview, that one file is treated as "differs".
  - Progress is shown for large imports. A failure part-way stops the import and reports what was written.
    Already-written files stay: they are only additions.
  - Afterwards the index is rebuilt and the file tree, canvas list and graph refresh.
  - A toast reads "Imported 17 files (3 saved as copies)". The vault check offers to find the copies later.

### Trash browser

- **Opening it.** A "Trash" entry in the sidebar footer, with a count, opens the Trash dialog. Settings links to it
  too.
- **Listing.**
  - Built from `.trash/<YYYY-MM-DD_HHMMSS>/<original path>`.
  - Grouped by the day trashed, newest first.
  - Each row shows the name, original folder, type (note or canvas), time trashed and size. The total size is
    shown at the top.
- **Preview.** Tapping a row shows a read-only preview: Markdown as plain text, and a canvas as its card count and
  title.
- **Restore.**
  - Moves the file back to its original path, creating folders as needed.
  - If that path is taken, it restores to `Name (restored).md` via `freePath`. It never overwrites.
  - Afterwards the index updates, the toast reads "Restored to <path>" with an "Open" action, and the restored item
    leaves the list.
- **Delete forever (one item).** A confirmation dialog names the file: "Delete 'X' forever? This can't be undone."
- **Empty trash.** A confirmation dialog states the count and size: "Permanently delete 23 items (1.4 MB)?" The
  destructive button is styled as such and is not the default focus.
- **Storage support.**
  - Deletion removes files one at a time, then removes trash folders that are now empty.
  - This needs one new `StorageAdapter` primitive, `removeEmptyDir(path)`. It throws if the directory isn't
    empty, so it can never delete content.
  - Vault methods: `listTrash()`, `restoreFromTrash(trashPath)`, `deleteFromTrash(trashPath)`, `emptyTrash()`.
  - All of them check that the path really is inside `.trash/`.

### Vault check (integrity scan)

- **Where.** In Settings, a "Check vault" button next to "Rebuild index". It reads every file fresh and never
  writes.
- **Findings, grouped, each with a count and tappable items:**
  - Files that can't be read (with the error message).
  - Damaged canvases (they fail to parse).
  - Canvas cards pointing to notes that don't exist.
  - Notes whose frontmatter can't be parsed (the same rule Promote uses).
  - Links to notes that don't exist: unresolved wikilinks and relationships, grouped by note.
  - Conflict, imported and restored copies (names ending `(conflict …)`, `(imported …)` or `(restored…)`), as a
    reminder to review and merge them by hand.
  - Files ATLAS doesn't show (other extensions), listed so the user knows they're there.
- **Results.** If nothing is found: "No problems found in N notes and M canvases." The results stay until the
  dialog closes. They are not saved.

### Storage warnings

- **When to check.** `navigator.storage.estimate()` runs at launch, after import or restore, and at most every
  10 minutes while ATLAS is in use.
- **Levels.**
  - From 80% of quota: a sidebar footer notice, "Storage 82% full".
  - From 95%: the same notice styled as urgent, suggesting Export and Empty trash.
  - Settings already shows the numbers. Add the percentage and the trash size.
  - Safari's quota figures are estimates. The wording says "about".
- **Storage full on save.**
  - A `QuotaExceededError` (or any write failure) during save shows a persistent banner: "Couldn't save — storage
    is full. Your text is still here; export or free space, then try again."
  - The editor keeps the unsaved text, and autosave retries after the next successful storage check.
  - This is tested by injecting a failing adapter.

## Left to the builder

- Exact component split and file names. Suggested: `src/backup/` for export and import logic, `src/vault/trash.ts`,
  `src/vault/check.ts`.
- Whether zip work runs on the main thread or in a worker. Main thread is fine if the 2,000-note fixture stays
  under about 1 s of blocking in the Codespace; otherwise use the async fflate API.
- Copy and icon details, using the existing design tokens and `Dialog`.
- E2E coverage. At minimum:
  - an export round-trip (export, then import into a fresh vault, gives identical files);
  - merge with all three outcomes;
  - unsafe paths in a crafted zip;
  - trash restore with a name collision;
  - empty trash with confirmation;
  - each vault-check finding;
  - the quota warning, using a stubbed estimate;
  - save failing with storage full.

## Not verified until tested on a real iPad

- The Share sheet delivering a `.zip` to Files.
- The file picker accepting a zip from Files and iCloud Drive.
- Behaviour in the Home Screen app compared with Safari.
- Real quota numbers.
