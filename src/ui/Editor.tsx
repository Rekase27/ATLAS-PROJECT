import { useEffect, type MutableRefObject } from 'react';
import { useAutosave, type SaveStatus } from '../app/useAutosave';
import type { Vault, NoteSnapshot } from '../vault/vault';

const STATUS_LABEL: Record<SaveStatus, string> = { saved: 'Saved', dirty: 'Edited', saving: 'Saving…', error: 'Not saved' };

interface Props {
  vault: Vault;
  note: NoteSnapshot;
  onSaved: (path: string, content: string, hash: string) => void;
  onConflict: (path: string, conflictPath: string, content: string) => void;
  onSaveError?: (path: string, error: unknown, content: string) => void;
  /** Lets the app flush pending edits before rename/trash. */
  flushRef: MutableRefObject<(() => Promise<boolean>) | null>;
}

/** Plain Markdown source editor. Remount with key={path} for each note. */
export function Editor({ vault, note, onSaved, onConflict, onSaveError, flushRef }: Props) {
  const { text, setText, status, error, flush } = useAutosave({
    save: (content, hash) => vault.save(note.path, content, hash),
    path: note.path,
    initialContent: note.content,
    initialHash: note.hash,
    onSaved,
    onConflict,
    ...(onSaveError ? { onError: onSaveError } : {}),
  });
  useEffect(() => {
    flushRef.current = flush;
    return () => {
      if (flushRef.current === flush) flushRef.current = null;
    };
  }, [flush, flushRef]);
  return (
    <div className="editor">
      <div className={`save-status ${status}`} role="status" aria-live="polite" data-testid="save-status">
        {STATUS_LABEL[status]}
        {error && `: ${error}`}
      </div>
      <textarea
        className="editor-input"
        aria-label="Note text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void flush()}
        spellCheck
        autoCapitalize="sentences"
      />
    </div>
  );
}
