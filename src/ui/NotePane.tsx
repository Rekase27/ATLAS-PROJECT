import { useRef, type MutableRefObject } from 'react';
import type { LinkResolver } from '../notes/links';
import { noteTitle } from '../vault/tree';
import type { NoteSnapshot, Vault } from '../vault/vault';
import { Editor } from './Editor';
import { Icon } from './Icon';
import { Preview } from './Preview';

export type ViewMode = 'edit' | 'preview';

interface Props {
  vault: Vault;
  note: NoteSnapshot | null;
  error: string | null;
  hasNotes: boolean;
  mode: ViewMode;
  openId: number;
  flushRef: MutableRefObject<(() => Promise<boolean>) | null>;
  resolver: LinkResolver;
  /** Another note's text, for ![[Note]] embeds shown in Preview. */
  noteText: (path: string) => string | null;
  /** Changes whenever any note changes, so embeds stay current. */
  indexVersion: number;
  onMode: (m: ViewMode) => void;
  onNewNote: () => void;
  /** A backup zip picked from the empty state; ATLAS shows what it contains before anything is imported. */
  onImportFile: (file: File) => void;
  onTrash: () => void;
  onHistory: () => void;
  onRename: () => void;
  onAskClaude: () => void;
  onPasteReply: () => void;
  /** This note was sent to an AI: keep the way back in view until a reply is used or dismissed. */
  awaitingReply: boolean;
  onDismissAwaiting: () => void;
  onOpen: (path: string) => void;
  onCreateLink: (target: string) => void;
  onTag: (tag: string) => void;
  onSaved: (path: string, content: string, hash: string) => void;
  onConflict: (path: string, conflictPath: string, content: string) => void;
  onSaveError: (path: string, error: unknown, content: string) => void;
  /** Stores images (picked, pasted or dropped) and returns the Markdown that shows each. */
  onAddImages: (files: File[]) => Promise<string[]>;
  /** Loads an image a note shows (a vault path or a ![[name]] embed) as a URL for <img>, or null. */
  loadImage: (ref: string, embed: boolean, notePath: string) => Promise<string | null>;
}

export function NotePane(p: Props) {
  const insertRef = useRef<((text: string) => void) | null>(null);
  if (p.error) {
    return (
      <div className="empty" role="alert">
        <h2>Could not open note</h2>
        <p>{p.error}</p>
      </div>
    );
  }
  if (!p.note) {
    if (p.hasNotes) {
      return (
        <div className="empty">
          <h2>Select a note</h2>
          <p>Choose a note from the sidebar, or create a new one.</p>
          <div className="empty-actions">
            <button type="button" className="btn primary" onClick={p.onNewNote}>
              <Icon name="plus" size={18} /> New note
            </button>
          </div>
          <p className="empty-keys">
            <kbd>⌘N</kbd> new note <span aria-hidden="true">·</span> <kbd>⌘O</kbd> open by name
          </p>
        </div>
      );
    }
    return (
      <div className="empty">
        <h2>Your vault is empty</h2>
        <p>Create your first note to get started, or bring in a backup from Files.</p>
        <div className="empty-actions">
          <button type="button" className="btn primary" onClick={p.onNewNote}>
            <Icon name="plus" size={18} /> New note
          </button>
          <label className="btn">
            <Icon name="import" size={18} /> Import backup…
            <input
              type="file"
              accept=".zip,application/zip"
              className="sr-only"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (f) p.onImportFile(f);
              }}
            />
          </label>
        </div>
        <p className="empty-keys">
          <kbd>⌘N</kbd> new note <span aria-hidden="true">·</span> <kbd>⌘O</kbd> open by name
        </p>
      </div>
    );
  }
  const note = p.note;
  return (
    <article className="note" aria-labelledby="note-title">
      <header className="note-header">
        <h1 id="note-title">{noteTitle(note.path)}</h1>
        <div className="segmented" role="group" aria-label="View mode">
          <button type="button" aria-pressed={p.mode === 'edit'} onClick={() => p.onMode('edit')}>
            Edit
          </button>
          <button type="button" aria-pressed={p.mode === 'preview'} onClick={() => p.onMode('preview')}>
            Preview
          </button>
        </div>
        <button type="button" className="btn ask-btn" onClick={p.onAskClaude} aria-label="Ask AI" title="Ask AI (⇧⌘J)">
          <Icon name="sparkle" />
          <span className="btn-label">Ask AI</span>
        </button>
        <button type="button" className="btn reply-btn" onClick={p.onPasteReply} aria-label="Paste the AI's reply" title="Paste the AI's reply">
          <Icon name="reply" />
          <span className="btn-label">Paste reply</span>
        </button>
        <label className="icon-btn" title="Add image">
          <Icon name="image" />
          <span className="sr-only">Add image</span>
          <input
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = '';
              if (!files.length) return;
              void (async () => {
                const md = await p.onAddImages(files);
                if (!md.length) return;
                if (p.mode !== 'edit') p.onMode('edit');
                // The editor may be mounting (from Preview): wait for it, then insert at the caret.
                for (let i = 0; i < 60 && !insertRef.current; i++) await new Promise((r) => requestAnimationFrame(r));
                insertRef.current?.(md.join('\n'));
              })();
            }}
          />
        </label>
        <button type="button" className="icon-btn" onClick={p.onRename} aria-label="Rename or move note" title="Rename / move">
          <Icon name="pencil" />
        </button>
        <button type="button" className="icon-btn" onClick={p.onHistory} aria-label="Note history" title="Note history"><Icon name="history" /></button>
        <button type="button" className="icon-btn" onClick={p.onTrash} aria-label="Move note to Trash" title="Move to Trash">
          <Icon name="trash" />
        </button>
      </header>
      {p.awaitingReply && (
        <div className="awaiting" role="status" data-testid="awaiting-reply">
          <Icon name="sparkle" size={18} />
          <span>Sent to your AI. When it replies, paste the reply here.</span>
          <button type="button" className="btn small primary" onClick={p.onPasteReply}>
            Paste reply
          </button>
          <button type="button" className="btn small" onClick={p.onDismissAwaiting}>
            Dismiss
          </button>
        </div>
      )}
      {p.mode === 'edit' ? (
        <Editor
          key={`${note.path}:${p.openId}`}
          vault={p.vault}
          note={note}
          onSaved={p.onSaved}
          onConflict={p.onConflict}
          onSaveError={p.onSaveError}
          flushRef={p.flushRef}
          insertRef={insertRef}
          onAddImages={p.onAddImages}
        />
      ) : (
        <Preview
          content={note.content}
          title={noteTitle(note.path)}
          resolver={p.resolver}
          onOpen={p.onOpen}
          onCreate={p.onCreateLink}
          onTag={p.onTag}
          loadImage={(ref, embed) => p.loadImage(ref, embed, note.path)}
          path={note.path}
          noteText={p.noteText}
          version={p.indexVersion}
        />
      )}
    </article>
  );
}
