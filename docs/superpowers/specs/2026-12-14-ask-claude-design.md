# Milestone 8: Ask Claude (hand-off) — design

Draft 2026-12-14, waiting for approval.

## Intent

The user wants Claude's help with their notes. They already pay for Claude Pro, and they don't want to pay for
anything else. A Pro subscription can't be used from inside another app: only Claude's own apps can use it, and
the Claude API is billed separately. So ATLAS doesn't call Claude itself. Instead it **hands off**:

1. The user picks exactly which notes Claude should see.
2. The user writes the request.
3. ATLAS bundles the request and the notes into one message.
4. The user sends that message to the Claude app through the iPad Share sheet, or copies and pastes it.
5. If Claude rewrites a note, the user pastes the reply back into ATLAS.
6. ATLAS shows a before/after comparison, and the note changes only when the user taps **Apply**.

This covers the three Milestone 8 backlog items without a paid service:
- **Provider configuration:** the "provider" is the user's own Claude app. No key and no account are stored.
- **Explicit context:** only the notes the user picked, and never the whole vault.
- **Edits as diffs with approval:** nothing changes without a reviewed comparison and a tap on Apply.

The design keeps a seam so that a later milestone can add "Claude inside ATLAS" with the user's own API key
(approach B), without redoing the picker or the comparison.

## Goals

1. **Ask Claude panel.**
   - **Where it opens from:**
     - an "Ask Claude" button in the note's toolbar, which starts the selection with the open note;
     - a keyboard shortcut (added to `shortcuts.ts`), which starts with the open note or, if none is open, an
       empty selection. ATLAS has no command palette, and this milestone doesn't add one (*my call*).
   - **What's in it:** the selected notes, the request box, quick starters and a send area.
2. **Explicit note selection.**
   - The selection starts with the open note only.
   - **Ways to add notes:**
     - **Add note…** — search by name, reusing the quick switcher.
     - **Add linked notes** — a checklist of the outgoing links and backlinks of every note already selected,
       counting the frontmatter relationships from Milestone 6. Notes already selected are left out, and every
       entry starts unticked. The button is disabled while nothing is selected (*my call*).
   - Remove any note with its ✕.
   - There is no "all notes" or "whole folder" option.
   - **Size shown:** the note count and an approximate size ("3 notes · about 4,200 words").
   - **Size warning:** above about 60,000 words, a warning says the message may be too long for one Claude
     message. The user can still send it.
3. **Request and quick starters.**
   - A free-text box.
   - **Starter chips** (*my call, see the open question below*). Each chip fills in the box, and the user can
     edit the text afterwards:
     - **Summarize** — "Summarize these notes."
     - **Ask** — places the cursor in the box, ready for a question.
     - **Find connections** — "What links these notes, and what's missing between them?"
     - **Improve writing** — only offered when exactly one note is selected. It asks for a rewrite and turns on
       reply format R (below).
4. **Message preview.**
   - A collapsible "What will be sent" section shows the exact text, so the user can see everything that will
     leave ATLAS.
5. **Send.**
   - **Send to Claude** (`navigator.share({ text })`): opens the Share sheet, and the user picks the Claude app.
   - **Copy** (clipboard): always available, and the fallback whenever sharing isn't possible.
   - After either one, a toast says "Sent — paste Claude's reply back here if it rewrote a note".
   - If the Share sheet needs a fresh tap, ATLAS asks for one, the same way Milestone 7 does.
6. **Bring a reply back** ("Paste Claude's reply" in the note toolbar).
   - **Paste box:** opens on the open note.
   - **Extracting the note text:**
     - If the reply contains a fenced Markdown block (format R), ATLAS takes the first ```` ```markdown ```` /
       ```` ```md ```` block.
     - Otherwise it uses the whole pasted text.
     - A line says which of the two it used, and the user can switch between them.
   - **Comparison:**
     - It is a line-based before/after diff: removed lines in red with "−", added lines in green with "+", and
       unchanged runs collapsed to "… 12 unchanged lines".
     - Colour is never the only signal: the −/+ marks carry the meaning too.
   - **Choices:**
     - **Apply to note:** replaces the note's text.
     - **Save as new note:** creates "Name (Claude).md" beside the note. The path is made unique with
       `availablePath`.
     - **Cancel.**
7. **Applying is safe and undoable.**
   - **Before:** any pending autosave is flushed. ATLAS then checks that the note still matches the version the
     comparison was built from. If it doesn't, ATLAS refuses and rebuilds the comparison: "This note changed —
     here's the updated comparison".
   - **The old version is kept:**
     - It is written to the Trash as "Name (before Claude).md", so it can be restored from the Trash browser.
     - Restoring it creates a separate note beside the original; it doesn't replace the note. This is the same
       rule as Milestone 7's "never overwrite" (*my call*).
     - This needs a new vault method that writes a file straight into the Trash, under the same lock and naming
       as `trash()`.
     - If that copy can't be written (for example, storage is full), nothing is applied.
   - **Saving:** the new text is saved through the normal `vault.save` path, with its hash check.
   - **Afterwards:**
     - the editor reloads the new text;
     - a toast says "Applied — the previous version is in the Trash" and offers **Undo** (*my call*):
       - Undo is offered only while the toast is showing (about 10 seconds).
       - It saves the previous text back with the usual hash check. If the note has changed since Apply (the user
         has typed), it refuses with "This note changed after applying — the previous version is still in the
         Trash".
       - The before copy stays in the Trash either way.
8. **No network.**
   - ATLAS itself sends nothing anywhere. The Content-Security-Policy stays at `connect-src 'self'`, and no new
     permission is requested.

### Message format (fixed copy)

```
<request text>

Use only the notes below. They are from my notes app, ATLAS. Each note starts with a "=== Note:" line.
[format R only:] Reply with the complete revised note inside one ```markdown code block, and put any comments
outside that block.

=== Note: Projects/Plan.md ===
<note text>

=== Note: Ideas.md ===
<note text>
```

Notes go in the order they were added. A note's text is sent as is, frontmatter included.

## Non-goals

- Calling Claude, or any AI service, from ATLAS: no API key, no network request, no account.
- Request history or saved conversations in ATLAS. The conversation lives in the Claude app.
- Applying a reply to several notes at once, or creating notes from a multi-note reply. Each reply applies to one
  note.
- Canvases as context. Only Markdown notes can be selected. Canvases could come later.
- Word-level (inline) diff, and merging individual hunks. It's whole reply or nothing; the user can edit
  afterwards.
- Detecting which note a reply was meant for. The reply applies to the note that is open.

## Anti-goals (failure even if it "works")

- Any path that puts notes into the message without the user selecting them, or that defaults to many notes.
- A note changing without the comparison being shown and Apply being tapped.
- Losing the previous text of a note: if the before copy can't be saved, the apply doesn't happen.
- Any wording that suggests ATLAS is connected to the user's Claude account or Pro plan.
- Adding a dependency or a network permission for this milestone.

## Constraints

- **Stack and storage:** TypeScript strict, React 19, the existing Vault / StorageAdapter, iPad Safari and Home
  Screen.
- **Touch and accessibility:** 44 px touch targets, labelled controls, and both light and dark themes.
- **Diff dependency:** none. A small line diff (LCS or Myers) lives in `src/ai/diff.ts`.
  - It must handle a 2,000-line note on both sides quickly (well under 100 ms on the Codespace CPU). That is
    tested.
- **Sharing:**
  - `navigator.share({ text })` with long text is not verified on a real iPad. Neither is the Claude app showing
    up in the Share sheet.
  - Both go on the real-iPad checklist. Copy is the guaranteed path.
- **Clipboard:** reading it may prompt or fail in Safari. The paste box relies on the user pasting (long-press →
  Paste). It does not call `navigator.clipboard.readText()`.

## Approaches considered

- **A. Hand-off to the Claude app (chosen by the user).**
  - **For:** free with Pro; no keys and no network; the user sees exactly what is sent.
  - **Against:** moving between the two apps, plus copying and pasting.
- **B. Claude inside ATLAS with the user's API key.**
  - **For:** the smoothest experience; edits arrive as comparisons directly.
  - **Against:** paid per use; it needs a key stored on the device and a wider CSP.
  - **Status:** deferred. The seam in the Architecture section keeps it open.
- **C. Open claude.ai with the request pre-filled in a link.**
  - **Against:** link length limits make it fail with real notes, it only opens the web app, and it depends on an
    undocumented URL parameter.
  - **Status:** dropped.

## Architecture (builder may refine)

- `src/ai/bundle.ts`: builds the message text from the request, the note list and the format R flag. It also
  counts words. Pure function.
- `src/ai/reply.ts`: pulls the first `markdown`/`md` fenced block out of the reply, falling back to the whole
  text. Pure function.
- `src/ai/diff.ts`: `diffLines(a, b)` returns a list of equal / removed / added runs. Pure function.
- `src/ai/target.ts`: the seam.
  - The `AskTarget` interface has one implementation now: `handoff`, which shares or copies the text.
  - A later API-key target would implement the same interface and return the reply text directly.
- **UI:**
  - `src/ui/AskClaudePanel.tsx` (selection, request, preview, send);
  - `src/ui/ReplyDialog.tsx` (paste, comparison, apply);
  - `src/ui/DiffView.tsx`.
- **Apply logic:** lives beside the existing save and trash code in `App.tsx`, or in a helper in `src/ai/`.
  - It reuses `ensureSaved()`, `vault.save` and `availablePath`.
  - It writes the before copy into `.trash` through the vault, so it appears in the Trash browser.

## Testing

- **Unit:**
  - bundle format, word count and format R;
  - reply extraction: no fence, `md` fence, two fences, an unclosed fence;
  - diff correctness, plus performance at 2,000 lines;
  - apply refuses when the hash is stale, and does nothing when the before copy fails.
- **E2E (WebKit iPad):**
  - the panel starts with only the open note;
  - adding a linked note;
  - Copy puts the exact text on the clipboard;
  - pasting a reply shows the comparison, Apply changes the note, and the before copy is in the Trash;
  - Undo;
  - Cancel changes nothing;
  - with storage full, nothing is applied.
- **Real iPad (checklist, not automated):**
  - the Share sheet with long text;
  - the Claude app shows up as a target;
  - pasting a long reply.

## Open question (my call, please check)

**Which starters:** I chose Summarize, Ask, Find connections and Improve writing, because you haven't said yet
what you'd mostly ask Claude. If you mainly want something else (for example study questions, a to-do list
pulled out of the notes, or translation), tell me and I'll swap the chips. It's a copy change, not a design change.

## Left to the builder

- **Placement:**
  - the panel's exact layout (sheet or side panel), following the existing Dialog and Inspector patterns;
  - the keyboard shortcut, chosen from the free keys in `shortcuts.ts`.
- **Word count method:** whitespace split is fine.
- **Diff algorithm:** any, if it meets the performance test.
