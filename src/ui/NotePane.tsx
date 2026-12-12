import { noteTitle } from '../vault/tree';
import type { NoteSnapshot } from '../vault/vault';
import { Icon } from './Icon';

interface Props {
  note: NoteSnapshot | null;
  error: string | null;
  hasNotes: boolean;
  onNewNote: () => void;
  onTrash: () => void;
}

export function NotePane({ note, error, hasNotes, onNewNote, onTrash }: Props) {
  if (error) {
    return (
      <div className="empty" role="alert">
        <h2>Could not open note</h2>
        <p>{error}</p>
      </div>
    );
  }
  if (!note) {
    return (
      <div className="empty">
        <h2>{hasNotes ? 'Select a note' : 'Your vault is empty'}</h2>
        <p>{hasNotes ? 'Choose a note from the sidebar, or create a new one.' : 'Create your first note to get started.'}</p>
        <button type="button" className="btn primary" onClick={onNewNote}>
          <Icon name="plus" size={18} /> New note
        </button>
      </div>
    );
  }
  return (
    <article className="note" aria-labelledby="note-title">
      <header className="note-header">
        <h1 id="note-title">{noteTitle(note.path)}</h1>
        <button type="button" className="icon-btn" onClick={onTrash} aria-label="Move note to Trash" title="Move to Trash">
          <Icon name="trash" />
        </button>
      </header>
      <p className="readonly-hint">Read-only preview — the Markdown editor arrives in Milestone 3.</p>
      <pre className="note-body" data-testid="note-body">
        {note.content || <span className="muted">Empty note</span>}
      </pre>
    </article>
  );
}
