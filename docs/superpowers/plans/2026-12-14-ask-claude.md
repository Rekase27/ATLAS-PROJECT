# Ask Claude (hand-off) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user send hand-picked notes plus a request to the Claude app (Share sheet or Copy), and bring a
rewrite back as a before/after comparison that changes the note only on Apply, keeps the old version in the Trash,
and can be undone.

**Architecture:**
- Pure logic in `src/ai/`:
  - `bundle.ts` (message text, word count, starters);
  - `context.ts` (linked-note candidates);
  - `reply.ts` (fenced-block extraction);
  - `diff.ts` (line diff and display rows);
  - `apply.ts` (apply, undo and save-as-new against the Vault);
  - `target.ts` (the hand-off seam: share and copy).
- The Vault gains `trashCopy`.
- UI: `AskClaudePanel`, `ReplyDialog` and `DiffView` in `src/ui/`, two toolbar buttons in `NotePane`, one shortcut,
  and an Undo toast. `App.tsx` wires them together.

**Tech Stack:** TypeScript strict, React 19, Vite 8, Vitest 5, Playwright WebKit (iPad Pro 11). No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-14-ask-claude-design.md`

## Global Constraints

- **No commits during execution.**
  - The user's standing rule: no commit, push or publish without explicit approval.
  - Work on branch `ask-claude`. Report at the end and ask before committing.
  - The ledger records "no commits" per task, and `task-done` uses BASE..HEAD of an uncommitted tree. This is ruled
    acceptable.
- **No new dependency and no network.**
  - `index.html` CSP stays exactly `connect-src 'self'`.
  - Nothing in `src/ai/` calls `fetch`, `XMLHttpRequest` or `WebSocket`.
- **Never suggest that ATLAS is connected to the user's Claude account or Pro plan.**
  - Copy says "Claude app", never "your account".
- **Only notes the user selected go into a message.**
  - No "select all" and no folder selection.
  - The selection starts with the open note only, or empty.
- **A note changes only after the comparison is shown and Apply is tapped.**
  - Before it changes, its previous text is written to the Trash as `<name> (before Claude).md`.
  - If that write fails, nothing is applied.
- **Exact copy:**
  - Intro line: `Use only the notes below. They are from my notes app, ATLAS. Each note starts with a "=== Note:" line.`
  - Format R line: ``Reply with the complete revised note inside one ```markdown code block, and put any comments outside that block.``
  - Note header: `=== Note: <path> ===`.
  - Share toast: `Sent — paste Claude's reply back here if it rewrote a note`.
  - Copy toast: `Copied — paste it into the Claude app, then paste Claude's reply back here if it rewrote a note`.
    *(This one is a plan call: "Sent" would be wrong after Copy.)*
  - Apply toast: `Applied — the previous version is in the Trash`, with button `Undo`.
  - Stale notice: `This note changed — here's the updated comparison`.
  - Undo refused: `This note changed after applying — the previous version is still in the Trash`.
  - Before copy failed: `Couldn't keep a copy of the current note, so nothing was changed. Empty the Trash to free space, then try again.`
  - Long warning: `This is long (over 60,000 words) and may not fit in one Claude message. You can still send it.`
- **Numbers and names:**
  - Long threshold: `LONG_MESSAGE_WORDS = 60_000`.
  - Undo window: `10_000` ms.
  - Diff context: 2 lines around each change.
  - Save-as-new label: `Claude`, giving `Name (Claude).md` via `vault.availablePath`.
- **Touch and accessibility:**
  - 44 px targets (`var(--touch)`) and labelled controls.
  - −/+ marks as well as colour.
  - Light and dark themes work, using existing tokens only.

## Review Focus

1. **A note containing its own code fences.** Claude's reply wraps a note that itself has ```` ```js … ``` ````
   blocks. Extraction must return the whole note, not stop at the first inner fence. Pinned in Task 1.
2. **Changing the selection after choosing Improve writing.** With Improve chosen, adding a second note turns
   format R off and hides the chip, and the message no longer contains the format R line. Pinned in Task 4.
3. **Windows line endings or a trailing newline in the pasted reply.** `\r\n` must not show every line as changed,
   and a single trailing newline difference must show as at most one changed line. Pinned in Task 2.
4. **A note in a folder.**
   - The before copy goes to `.trash/<stamp>/Projects/A (before Claude).md`.
   - Restoring it from the Trash creates `Projects/A (before Claude).md` beside the note and never replaces
     `Projects/A.md`.

   Pinned in Task 3.
5. **Applying twice within one second.** The second before copy must not overwrite the first; it gets the `(dup)`
   name. Pinned in Task 3.

---

### Task 1: Message bundle, starters, linked candidates and reply extraction

**Files:**
- Create: `src/ai/bundle.ts`, `src/ai/context.ts`, `src/ai/reply.ts`
- Test: `tests/unit/ai-bundle.test.ts`, `tests/unit/ai-reply.test.ts`

**Interfaces:**
- Produces:
  - `interface BundleNote { path: string; content: string }`
  - `buildMessage(request: string, notes: BundleNote[], rewrite: boolean): string`. The output is exactly
    `request.trim()`, then `"\n\n"`, then the intro line, then (if `rewrite`) `"\n"` and the format R line, then
    `"\n\n"`, then the notes. Each note is `=== Note: <path> ===\n<content>`, and notes are joined by `"\n\n"`. The
    notes keep the order given.
  - `countWords(text: string): number`: the number of whitespace-separated non-empty tokens.
  - `LONG_MESSAGE_WORDS = 60_000`.
  - `type StarterId = 'summarize' | 'ask' | 'connections' | 'improve'`
  - `STARTERS: { id: StarterId; label: string; text: string; rewrite: boolean }[]`, in this order:
    - `summarize`: "Summarize", text "Summarize these notes.", `rewrite` false;
    - `ask`: "Ask", text "", `rewrite` false;
    - `connections`: "Find connections", text "What links these notes, and what's missing between them?",
      `rewrite` false;
    - `improve`: "Improve writing", text "Improve the writing of this note. Keep its meaning, links and
      frontmatter.", `rewrite` true. *(The improve text is a plan call; the spec doesn't fix it.)*
  - `linkedCandidates(index: NoteIndex, selected: string[]): string[]`:
    - the union, over every selected path, of:
      - `outgoing(p)` targets that resolve to a note;
      - `backlinks(p)`;
      - `relationsFrom(p)` targets that resolve to a note;
      - `relationsTo(p)` sources;
    - minus `selected`, keeping only paths in `index.paths`, de-duplicated and sorted;
    - `[]` when `selected` is empty.
  - `extractReply(reply: string): { fenced: string | null; whole: string }`:
    - `whole` is the reply with `\r\n` turned into `\n` and outer whitespace trimmed.
    - `fenced` is the body of the first block whose opening line matches `/^(`{3,}|~{3,})\s*(markdown|md)\s*$/i`.
      - The block ends at the first later line that is only the same fence character, repeated at least as many
        times as the opener, **and** is not closing an inner fence.
      - Track inner fences: a fence line followed by an info string opens an inner block, and a bare fence line
        closes it.
      - The body excludes the fence lines, keeps the inner newlines, and gains no trailing newline.
      - `null` if there is no such block or it is never closed.

- [ ] **Step 1: Write failing tests**
  - `ai-bundle.test.ts`:
    - `buildMessage('  Summarize.  ', [{path:'A.md',content:'a'},{path:'P/B.md',content:'b'}], false)` equals
      exactly `'Summarize.\n\nUse only the notes below. They are from my notes app, ATLAS. Each note starts with a "=== Note:" line.\n\n=== Note: A.md ===\na\n\n=== Note: P/B.md ===\nb'`.
    - With `rewrite` true, the line after the intro is the exact format R line.
    - `countWords(' one  two\nthree ')` is 3, and `countWords('')` is 0.
    - `STARTERS.map(s => s.id)` equals `['summarize','ask','connections','improve']`, and only `improve` has
      `rewrite`.
    - `linkedCandidates`: build a `NoteIndex` from a `MemoryStorage` vault with these notes:
      - `A.md` → `[[B]]`;
      - `C.md` → `[[A]]`;
      - `D.md` with frontmatter `parent: "[[A]]"`;
      - `E.md` unrelated.

      Assertions:
      - `linkedCandidates(index, ['A.md'])` equals `['B.md','C.md','D.md']`.
      - With `['A.md','B.md']`, `B.md` is excluded.
      - With `[]` the result is `[]`.
      - A link to a missing note is not listed.
  - `ai-reply.test.ts`:
    - No fence: `fenced` is null and `whole` is trimmed.
    - A ```` ```md ```` block between prose returns only its body.
    - Two markdown blocks: the first wins.
    - An unclosed fence gives null.
    - `\r\n` input gives `\n` in both outputs.
    - **Review Focus 1:** a ```` ```markdown ```` block containing ```` ```js\nx()\n``` ```` and then `after`
      returns the full body, including the inner block and `after`.
    - A ```` ````markdown ```` (4-backtick) block containing a ```` ``` ```` line returns everything up to
      ```` ```` ````.

- [ ] **Step 2: Run** `npx vitest run tests/unit/ai-bundle.test.ts tests/unit/ai-reply.test.ts`.
  Expected: FAIL (modules not found).
- [ ] **Step 3: Implement** the three modules with the signatures above. `context.ts` imports `NoteIndex` as a type
  only.
- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 2: Line diff and display rows

**Files:**
- Create: `src/ai/diff.ts`
- Test: `tests/unit/ai-diff.test.ts`

**Interfaces:**
- Produces:
  - `type DiffRun = { kind: 'equal' | 'removed' | 'added'; lines: string[] }`
  - `diffLines(a: string, b: string): DiffRun[]`:
    - normalizes `\r\n` to `\n`, then splits on `\n`;
    - adjacent runs never share a kind;
    - removed comes before added inside a change;
    - no empty runs.
  - `type DiffRow = { kind: 'equal' | 'removed' | 'added'; text: string } | { kind: 'skip'; count: number }`
  - `displayRows(runs: DiffRun[], context = 2): DiffRow[]`: equal lines more than `context` away from any change
    collapse into one `skip` row with their count.
  - `hasChanges(runs: DiffRun[]): boolean`

- [ ] **Step 1: Write failing tests**
  - `diffLines('a\nb\nc', 'a\nB\nc')` equals `[{equal,['a']},{removed,['b']},{added,['B']},{equal,['c']}]`.
  - Identical inputs give one equal run, and `hasChanges` is false.
  - `diffLines('', 'x')` equals `[{removed,['']},{added,['x']}]`.
  - Joining every non-added run's lines gives back `a`; joining every non-removed run's lines gives back `b`.
    Check this on 20 seeded random pairs.
  - **Review Focus 3:**
    - `diffLines('a\r\nb', 'a\nb')` has no changes.
    - `diffLines('a\nb', 'a\nb\n')` changes at most one line.
  - `displayRows` on 20 equal lines, one change, then 20 equal lines gives `skip 18`, 2 equal, removed, added,
    2 equal, `skip 18`.
  - **Performance:**
    - a 2,000-line note with every 20th line edited diffs in under 100 ms;
    - two completely different 2,000-line texts diff in under 500 ms.

    Use `performance.now()`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/ai-diff.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**
  1. Trim the common prefix and suffix.
  2. Diff the middle with Myers O(ND), or an LCS over `Uint32Array` rows. Either is fine if the performance tests
     pass.
- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 3: `Vault.trashCopy` and apply / undo / save-as-new

**Files:**
- Modify: `src/vault/vault.ts`
- Create: `src/ai/apply.ts`
- Test: `tests/unit/ai-apply.test.ts`

**Interfaces:**
- Consumes: `Vault.read/save/create/availablePath`, `withLock`, and the trash naming from `trashFile`.
- Produces:
  - `Vault.trashCopy(path: string, content: string, label: string): Promise<string>`:
    - It writes `content` to `.trash/<stamp>/<dir>/<base> (<label>).md`, using the same `stamp` as `trashFile`, and
      returns that path.
    - It runs under `withLock('.trash', …)`.
    - If the destination exists, it uses `availablePath(dest, 'dup')`.
    - It writes through `createFile`, so a failed write leaves no file.
    - `path` must be a note path.
  - `type ApplyResult`:
    - `{ status: 'applied'; hash: string; before: string; beforeTrashPath: string }`
    - `{ status: 'stale'; current: NoteSnapshot }`
    - `{ status: 'unchanged' }`
    - `{ status: 'conflict'; conflictPath: string }`
  - `applyReply(vault: Vault, path: string, next: string, baseHash: string): Promise<ApplyResult>`:
    1. Read the note.
    2. If its hash ≠ `baseHash`, return `stale` with the current snapshot.
    3. If its content equals `next`, return `unchanged`.
    4. `trashCopy(path, current.content, 'before Claude')`. If this throws, the error propagates and the note is
       untouched.
    5. `vault.save(path, next, baseHash)`, mapping a `conflict` result to `conflict`.
  - `undoApply(vault: Vault, path: string, before: string, appliedHash: string): Promise<{ status: 'undone'; hash: string } | { status: 'changed' }>`
    - Read the note. If its hash ≠ `appliedHash`, return `changed`. Otherwise save `before` with base `appliedHash`.
  - `saveAsNew(vault: Vault, path: string, content: string): Promise<string>`:
    `vault.create(await vault.availablePath(path, 'Claude'), content)`, returning the new path.

- [ ] **Step 1: Write failing tests** in `ai-apply.test.ts` (`MemoryStorage`, fixed clock
  `() => new Date(2026, 11, 14, 9, 30, 0)`):
  - **Apply:**
    - It changes `Projects/A.md` from `old` to `new`.
    - The result has `status 'applied'` and `before 'old'`.
    - `beforeTrashPath` is `.trash/2026-12-14_093000/Projects/A (before Claude).md`, holding `old`.
    - `listTrash()` shows it, with `original` `Projects/A (before Claude).md`.
  - **Restoring that trash item** returns `Projects/A (before Claude).md`, and `Projects/A.md` still reads `new`
    (Review Focus 4).
  - **Stale:** after an external `save` changes the note, `applyReply` with the old hash returns `stale` with the
    new content, the note is unchanged, and the Trash is empty.
  - **Unchanged:** applying identical text returns `unchanged` and writes no Trash item.
  - **Before copy fails:** use a `MemoryStorage` subclass whose `writeText` throws `QuotaExceededError` for paths
    under `.trash/`. `applyReply` rejects, the note still reads `old`, and there are no files under `.trash`.
  - **Applying twice in the same second** gives two Trash items, the second named `… (before Claude) (dup).md`.
    Both contents are kept (Review Focus 5).
  - **Undo:**
    - `undoApply` right after apply gives `undone`, and the note reads `old`.
    - After an extra save of `typed`, it gives `changed`, and the note reads `typed`.
  - **Save as new:**
    - `saveAsNew(vault,'Projects/A.md','x')` returns `Projects/A (Claude).md`.
    - A second call returns `Projects/A (Claude 2).md`.
    - The original is untouched.
- [ ] **Step 2: Run** `npx vitest run tests/unit/ai-apply.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `trashCopy` in `vault.ts` beside `trashFile`, and the three functions in `src/ai/apply.ts`.
- [ ] **Step 4: Run** `npx vitest run tests/unit/ai-apply.test.ts tests/unit/trash.test.ts`. Expected: PASS.

### Task 4: Ask Claude panel, hand-off target, toolbar button and shortcut

**Files:**
- Create: `src/ai/target.ts`, `src/ui/AskClaudePanel.tsx`
- Modify:
  - `src/ui/NotePane.tsx` (new prop `onAskClaude: () => void`, and an "Ask Claude" button in the toolbar);
  - `src/ui/Icon.tsx` (add `sparkle` and `reply` icons);
  - `src/app/shortcuts.ts` (`'ask-claude'`, key `j`, shift, label `⇧⌘J`);
  - `src/App.tsx`, `src/styles.css`, `tests/unit/shortcuts.test.ts`
- Test: `tests/e2e/ai.spec.ts` (new)

**Interfaces:**
- Consumes: `buildMessage`, `countWords`, `LONG_MESSAGE_WORDS`, `STARTERS`, `linkedCandidates` (Task 1),
  `ShareNeedsTapError` (`src/backup/deliver.ts`), `fuzzyScore` (`src/search/fuzzy.ts`), and `Dialog`.
- Produces:
  - `type ShareOutcome = 'shared' | 'cancelled'`
  - `interface AskTarget { readonly kind: 'handoff'; canShare(): boolean; share(text: string): Promise<ShareOutcome>; copy(text: string): Promise<void> }`
    - The doc comment says that a later API-key target returns the reply directly.
  - `handoffTarget: AskTarget`:
    - `share` calls `navigator.share({ text })`;
    - an `AbortError` gives `cancelled`;
    - a `NotAllowedError` throws `ShareNeedsTapError`;
    - `copy` uses `navigator.clipboard.writeText`.
  - `AskClaudePanel` props:
    `{ open: boolean; initial: string[]; index: NoteIndex; vault: Vault; target: AskTarget; onClose: () => void; onToast: (m: string) => void }`
- **Behaviour:**
  - **Opening:**
    - Each time the panel opens, the selection resets to `initial` and the note texts are read with `vault.read`.
    - `App` calls `ensureSaved()` before opening the panel.
    - Opened from the toolbar, `initial` is `[note.path]`.
    - Opened from the shortcut, it is `[note.path]` when the note view is showing a note, otherwise `[]`.
  - **Selected notes list:** each note has a ✕ with aria-label `Remove <title>`. Below it, the summary line
    `<n> note(s) · about <N> words`, with N formatted by `toLocaleString('en-US')` and counted over the whole message.
  - **Add note…:**
    - an inline search field labelled `Find a note to add`;
    - up to 8 `fuzzyScore` matches over `index.paths` not yet selected;
    - tapping a match adds it.
  - **Add linked notes:**
    - It is disabled when nothing is selected.
    - It shows a checklist of `linkedCandidates`, with every entry unticked, and an `Add selected` button.
  - **Starter chips:**
    - Improve writing is shown only while exactly one note is selected.
    - Choosing a chip sets the request text and `rewrite = starter.rewrite`. Ask focuses the box.
    - Whenever the selection count isn't 1, `rewrite` resets to false (Review Focus 2).
  - **Request box:** a textarea labelled `Your request`.
  - **Preview:** `<details>` with summary `What will be sent`, and a `<pre data-testid="ask-preview">` showing exactly
    `buildMessage(...)`.
  - **Long warning:** shown when the message has more than `LONG_MESSAGE_WORDS` words.
  - **Buttons:**
    - `Send to Claude` is shown only when `target.canShare()`. `Copy` is always shown.
    - Both are disabled when the request is blank or no note is selected; a hint then says
      `Write a request and pick at least one note`.
  - **After sending:**
    - Success shows the matching toast and closes the panel.
    - `ShareNeedsTapError` shows, inside the panel, `Tap Send to Claude again to open the Share sheet`.
    - `cancelled` keeps the panel open.

- [ ] **Step 1: Write failing tests**
  - `shortcuts.test.ts`: ⇧⌘J maps to `ask-claude`.
  - `ai.spec.ts`:
    - Record every request whose URL doesn't start with `baseURL` in an array, and assert it stays empty at the end of
      each test.
    - Stub `navigator.clipboard.writeText` as in `recovery.spec.ts`.
    - **"starts with only the open note and copies the exact message":**
      1. Create notes `B` (`bee`) and `A` (`see [[B]]`), with A open.
      2. Tap `Ask Claude`. The dialog `Ask Claude` lists exactly one selected note, `A`.
      3. There is no button matching `/all notes/i`.
      4. Tap `Add linked notes`, tick `B`, then tap `Add selected`.
      5. Tap the `Summarize` chip, then tap `Copy`.
      6. The clipboard equals the text in `ask-preview`, which contains `=== Note: A.md ===\nsee [[B]]` and
         `=== Note: B.md ===\nbee`.
      7. The toast shows the copy text, and the dialog is closed.
    - **"Send to Claude uses the Share sheet":**
      - Stub `navigator.share` to capture `text`, and `navigator.canShare` to return true.
      - The captured text equals the preview, and the share toast shows.
    - **"Improve writing only for one note":**
      1. With one note selected, the `Improve writing` chip is visible. Choosing it puts the format R line in the
         preview.
      2. Add a second note. The chip is hidden, and the preview no longer contains `Reply with the complete revised
         note`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/shortcuts.test.ts && npx playwright test tests/e2e/ai.spec.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** `target.ts`, the panel, the NotePane button (aria-label `Ask Claude`, icon `sparkle`), the
  shortcut and the App wiring (`dialog === 'ask-claude'` state).
- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 5: Reply dialog, comparison, Apply / Save as new / Undo, and docs

**Files:**
- Create: `src/ui/ReplyDialog.tsx`, `src/ui/DiffView.tsx`
- Modify:
  - `src/ui/NotePane.tsx` (prop `onPasteReply: () => void`, plus a button with aria-label `Paste Claude's reply`
    and icon `reply`);
  - `src/App.tsx`, `src/styles.css`;
  - `docs/BACKLOG.md` (Milestone 8 items ticked, plus a real-iPad line for Share sheet text / Claude app target /
    long paste);
  - `docs/ARCHITECTURE.md` (an "AI hand-off (Milestone 8)" section: no network, the CSP unchanged, and the seam);
  - `src/ui/SettingsPanel.tsx`, if it lists shortcuts (add ⇧⌘J).
- Test: extend `tests/e2e/ai.spec.ts`

**Interfaces:**
- Consumes: `extractReply` (Task 1), `diffLines` / `displayRows` / `hasChanges` (Task 2), and `applyReply` /
  `undoApply` / `saveAsNew` (Task 3).
- Produces:
  - `DiffView` props `{ rows: DiffRow[] }`.
    - It renders `role="group" aria-label="Changes"`.
    - Each line is a `.diff-line.removed|added|equal` with a visible prefix `−` / `+` / space.
    - Skip rows read `… <n> unchanged line(s)`.
  - `ReplyDialog` props:
    `{ open: boolean; base: NoteSnapshot | null; notice: string | null; error: string | null; busy: boolean; onApply: (content: string) => void; onSaveAsNew: (content: string) => void; onClose: () => void }`
    - **Paste box:** a textarea labelled `Claude's reply`.
    - **Source line:** when `fenced` exists, `Using the Markdown block from the reply` with a button `Use the whole
      reply instead`; otherwise `Using the whole reply`. If both exist, the button toggles back with `Use only the
      Markdown block`.
    - **Comparison:** `DiffView` of `base.content` against the chosen text.
    - **Buttons:** `Apply to note` (disabled unless `hasChanges`, with hint `No changes compared with the note`),
      `Save as new note` and `Cancel`.
    - **Messages:** `notice` shows as a status line; `error` as `role="alert"`.
- **App behaviour:**
  - **Opening:** `ensureSaved()`, then `vault.read(note.path)` gives `base`, then the dialog opens.
  - **Apply:**
    - `applied`:
      1. `index.update`, `setNote`, `setOpenId(+1)`, `refreshTrash()`, close the dialog.
      2. Set `undo = { path, before, hash }` and render it in the toast area as `data-testid="undo-toast"` with the
         Apply toast text and an `Undo` button. It clears after `10_000` ms.
    - `stale`: set `base = current`, keep the pasted text, and show the stale notice.
    - `unchanged`: close the dialog with toast `No changes to apply`.
    - `conflict`: close and set the same banner style as `finishPromote`'s conflict, then reload.
    - A thrown error shows the before-copy-failed copy as `error`, and the dialog stays open.
  - **Undo:**
    1. `ensureSaved()`, then `undoApply`.
    2. `undone` updates the note and index and shows toast `Undone`.
    3. `changed` shows the Undo-refused copy.
    4. Either way, the undo toast clears.
  - **Save as new:** `saveAsNew`, `reload()`, `rebuildIndex()`, close, then toast `Saved as “<title>”`.

- [ ] **Step 1: Write failing e2e tests** in `ai.spec.ts`. Use the note `A` with `line1\nline2\nline3`, and the reply
  ``Here you go:\n```markdown\nline1\nLINE2\nline3\n```\nHope it helps.``
  - **"apply shows the comparison, changes the note, keeps the old one in the Trash, and undo restores it":**
    1. Open `Paste Claude's reply` and fill the reply.
    2. The source line reads `Using the Markdown block from the reply`.
    3. The group `Changes` contains `− line2` and `+ LINE2`.
    4. `Apply to note`: the editor and `readVaultFile('A.md')` give `line1\nLINE2\nline3`.
    5. The `undo-toast` is visible, and `Trash (1)` shows; the Trash dialog lists `A (before Claude)`.
    6. `Undo`: the file reads `line1\nline2\nline3` again.
  - **"cancel changes nothing":** paste, then Cancel. The file is unchanged and the Trash count is 0.
  - **"note changed elsewhere":**
    1. After the dialog opens, `writeVaultFile(page,'A.md','other')`.
    2. `Apply to note` shows the stale notice, and the comparison now contains `− other`.
    3. The file still reads `other`.
  - **"storage full applies nothing":**
    1. Use the `__failWrites` init script from `trash.spec.ts`.
    2. Turn it on after the dialog opens, then Apply.
    3. An alert shows the before-copy-failed text, and the file is still `line1\nline2\nline3`.
  - **"save as new note":** creates `A (Claude).md` with `line1\nLINE2\nline3`, and `A.md` is unchanged.
  - **"no fence uses the whole reply":** pasting `just text` shows `Using the whole reply`.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/ai.spec.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `DiffView`, `ReplyDialog`, the NotePane button, the App wiring (apply, undo toast, save as
  new) and the styles:
  - `.diff-line.removed` uses `--danger-fill` at low alpha;
  - `.diff-line.added` uses the existing accent / success token;
  - the font is monospace;
  - each line wraps.

  Then update the docs.
- [ ] **Step 4: Run the full checks**:
  - `npm run build && npx vitest run && npx playwright test`.
  - Expected: the build passes; all unit tests pass (155 existing + new, 2 skipped); all e2e pass (49 existing + new).
  - Record the bundle size against 458.05 kB / 143.32 kB gzip.
- [ ] **Step 5: Screenshots** (light and dark, iPad Pro 11) of the Ask Claude panel and the comparison. Save them to
  the scratchpad and check them for contrast and 44 px targets.

## Closing checks (after Task 5)

- `grep -rn "fetch(\|XMLHttpRequest\|WebSocket" src/ai` gives no output.
- `grep -n "connect-src 'self'" index.html` still matches.
- `git status` shows no `.claude/`, `.mcp.json` or `skills-lock.json` staged.
- Report the state, changes and real-iPad checklist to the user, and ask before committing.
