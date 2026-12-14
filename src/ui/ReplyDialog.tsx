import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { diffLines, displayRows, hasChanges } from '../ai/diff';
import { extractReply, fitToNote } from '../ai/reply';
import { noteTitle } from '../vault/tree';
import type { NoteSnapshot } from '../vault/vault';
import { Dialog } from './Dialog';
import { DiffView } from './DiffView';
import { plural } from './format';

interface Props {
  open: boolean;
  /** The note as it was when the comparison was built. Apply only succeeds if it still matches. */
  base: NoteSnapshot | null;
  notice: string | null;
  error: string | null;
  busy: boolean;
  onApply: (content: string) => void;
  onSaveAsNew: (content: string) => void;
  onClose: () => void;
}

/** Paste Claude's reply, see exactly what would change, and only then apply it. */
export function ReplyDialog({ open, base, notice, error, busy, onApply, onSaveAsNew, onClose }: Props) {
  const [reply, setReply] = useState('');
  const [useWhole, setUseWhole] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReply('');
    setUseWhole(false);
  }, [open]);

  const extracted = useMemo(() => extractReply(reply), [reply]);
  const fromBlock = extracted.fenced !== null && !useWhole;
  const raw = fromBlock ? extracted.fenced! : extracted.whole;
  const text = base ? fitToNote(base.content, raw) : raw;
  // Diffing a long note on every keystroke would lag typing; React catches up when the user pauses.
  const deferredText = useDeferredValue(text);
  const runs = useMemo(() => (base && deferredText ? diffLines(base.content, deferredText) : []), [base, deferredText]);
  const rows = useMemo(() => displayRows(runs), [runs]);
  const changed = hasChanges(runs) && deferredText === text;
  const removed = runs.reduce((n, r) => n + (r.kind === 'removed' ? r.lines.length : 0), 0);
  const added = runs.reduce((n, r) => n + (r.kind === 'added' ? r.lines.length : 0), 0);

  return (
    <Dialog title="Paste Claude's reply" open={open} onClose={onClose} wide>
      {base && (
        <p className="muted ask-lede">
          Paste the reply for “{noteTitle(base.path)}”. Nothing changes until you tap Apply, and the current version is kept in the Trash.
        </p>
      )}
      <label className="field">
        <span>Claude's reply</span>
        <textarea rows={5} value={reply} onChange={(e) => setReply(e.target.value)} />
      </label>

      {reply.trim() !== '' && (
        <div className="reply-source">
          <span>{fromBlock ? 'Using the Markdown block from the reply' : 'Using the whole reply'}</span>
          {extracted.fenced !== null && (
            <button type="button" className="link-btn" onClick={() => setUseWhole((w) => !w)}>
              {useWhole ? 'Use only the Markdown block' : 'Use the whole reply instead'}
            </button>
          )}
        </div>
      )}

      {reply.trim() !== '' && !fromBlock && (
        <p className="reply-notice">
          This is Claude's whole reply, including any comments. Check it before applying, or save it as a new note.
        </p>
      )}
      {notice && (
        <p className="reply-notice" role="status">
          {notice}
        </p>
      )}
      {reply.trim() !== '' && base && (
        <section className="ask-section" aria-labelledby="reply-compare-heading">
          <h3 id="reply-compare-heading">
            Changes to “{noteTitle(base.path)}”
            <span className="diff-legend muted">
              <span className="diff-key removed">− removed</span> <span className="diff-key added">+ added</span>
            </span>
          </h3>
          {changed ? (
            <>
              <p className="diff-summary" data-testid="diff-summary" aria-live="polite">
                {plural(removed, 'line')} removed, {added} added
              </p>
              <DiffView rows={rows} />
            </>
          ) : (
            <p className="muted">No changes compared with the note</p>
          )}
        </section>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      <div className="dialog-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn" disabled={!text || busy} onClick={() => onSaveAsNew(text)}>
          Save as new note
        </button>
        <button type="button" className="btn primary" disabled={!changed || busy} onClick={() => onApply(text)}>
          Apply to note
        </button>
      </div>
    </Dialog>
  );
}
