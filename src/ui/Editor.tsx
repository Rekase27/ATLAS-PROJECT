import { Suspense, lazy, useEffect, useRef, type ClipboardEvent, type DragEvent, type MutableRefObject } from 'react';
import type { BigEditorApi } from './BigEditor';

import { useAutosave, type SaveStatus } from '../app/useAutosave';
import type { Vault, NoteSnapshot } from '../vault/vault';

/** Notes this long open in the editor that lays out only what is on screen (loaded on demand). */
export const BIG_NOTE_CHARS = 100_000;
/** The big editor once downloaded: rendered directly, because a Suspense boundary holds its content back ~300 ms. */
let loadedBigEditor: typeof import('./BigEditor').default | null = null;
const loadBigEditor = () =>
  import('./BigEditor').then((m) => {
    loadedBigEditor = m.default;
    return m;
  });
const BigEditor = lazy(() =>
  loadBigEditor().catch(() => ({
    // Offline before the big editor was ever downloaded: the plain text box still edits the note, only slower.
    default: (p: { initial: string; onChange: (t: string) => void; onBlur: () => void }) => (
      <textarea className="editor-input" aria-label="Note text" defaultValue={p.initial} onChange={(e) => p.onChange(e.target.value)} onBlur={p.onBlur} />
    ),
  })),
);

/** Downloads the big editor ahead of time (when the app is idle), so huge notes open fast and offline. */
export function prefetchBigEditor(): void {
  void loadBigEditor().catch(() => undefined);
}

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: 'Saved',
  dirty: 'Edited',
  saving: 'Saving…',
  error: 'Not saved',
};

interface Props {
  vault: Vault;
  note: NoteSnapshot;
  onSaved: (path: string, content: string, hash: string) => void;
  onConflict: (path: string, conflictPath: string, content: string) => void;
  onSaveError?: (path: string, error: unknown, content: string) => void;
  /** Lets the app flush pending edits before rename/trash. */
  flushRef: MutableRefObject<(() => Promise<boolean>) | null>;
  /** Lets the note header insert text (e.g. a picked image) at the caret. */
  insertRef?: MutableRefObject<((text: string) => void) | null> | undefined;
  /** Stores pasted or dropped images and returns the Markdown that shows them. */
  onAddImages?: ((files: File[]) => Promise<string[]>) | undefined;
}

const imagesIn = (list: FileList | null | undefined) =>
  [...(list ?? [])].filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|heic|svg)$/i.test(f.name));

/** Plain Markdown source editor. Remount with key={path} for each note. */
export function Editor({ vault, note, onSaved, onConflict, onSaveError, flushRef, insertRef, onAddImages }: Props) {
  const { text, setText, status, error, flush } = useAutosave({
    save: (path, content, hash) => vault.save(path, content, hash),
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

  // Decided once per note (the editor is remounted for each): a huge note keeps the big editor while it is open.
  const big = useRef(note.content.length >= BIG_NOTE_CHARS).current;
  const bigApi = useRef<BigEditorApi | null>(null);
  const LoadedBig = loadedBigEditor;
  const area = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef(text);
  textRef.current = text;
  /** Whether the person has placed the caret yet; before that, inserts go at the end rather than the top. */
  const placed = useRef(false);
  /** Inserts a block at the caret (or the end), on lines of its own, and puts the caret after it. */
  const insert = (block: string) => {
    if (big) return bigApi.current?.insert(block);
    const ta = area.current;
    const cur = textRef.current;
    const start = ta && placed.current ? ta.selectionStart : cur.length;
    const end = ta && placed.current ? ta.selectionEnd : cur.length;
    const before = start > 0 && cur[start - 1] !== '\n' ? '\n' : '';
    const after = end < cur.length && cur[end] !== '\n' ? '\n' : '';
    const ins = `${before}${block}${after}`;
    setText(cur.slice(0, start) + ins + cur.slice(end));
    const caret = start + before.length + block.length;
    requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(caret, caret);
    });
  };
  const insertLatest = useRef(insert);
  insertLatest.current = insert;
  useEffect(() => {
    if (!insertRef) return;
    const fn = (t: string) => insertLatest.current(t);
    insertRef.current = fn;
    return () => {
      if (insertRef.current === fn) insertRef.current = null;
    };
  }, [insertRef]);

  const addImages = async (files: File[]) => {
    if (!onAddImages || !files.length) return;
    const md = await onAddImages(files);
    if (md.length) insert(md.join('\n'));
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = imagesIn(e.clipboardData?.files);
    if (!files.length || !onAddImages) return;
    e.preventDefault();
    void addImages(files);
  };
  const onDrop = (e: DragEvent<HTMLTextAreaElement>) => {
    const files = imagesIn(e.dataTransfer?.files);
    if (!files.length || !onAddImages) return;
    e.preventDefault();
    // Put the caret where the image was dropped when the browser can tell (Safari and Chrome can).
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offset: number } | null;
    };
    const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
    if (pos && area.current) {
      area.current.setSelectionRange(pos.offset, pos.offset);
      placed.current = true;
    }
    void addImages(files);
  };
  return (
    <div className="editor">
      <div className={`save-status ${status}`} role="status" aria-live="polite" data-testid="save-status">
        {STATUS_LABEL[status]}
        {error && `: ${error}`}
      </div>
      {big && LoadedBig ? (
        <LoadedBig
          initial={note.content}
          onChange={setText}
          onBlur={() => void flush()}
          apiRef={bigApi}
          onImages={onAddImages ? (files) => void addImages(files) : undefined}
          imagesIn={imagesIn}
        />
      ) : big ? (
        <Suspense fallback={<div className="editor-input big-editor loading">Opening a long note…</div>}>
          <BigEditor
            initial={note.content}
            onChange={setText}
            onBlur={() => void flush()}
            apiRef={bigApi}
            onImages={onAddImages ? (files) => void addImages(files) : undefined}
            imagesIn={imagesIn}
          />
        </Suspense>
      ) : (
        <textarea
          ref={area}
          className="editor-input"
          aria-label="Note text"
          value={text}
          onPaste={onPaste}
          onFocus={() => (placed.current = true)}
          onDrop={onDrop}
          onDragOver={(e) => {
            if (onAddImages && [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file')) e.preventDefault();
          }}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void flush()}
          spellCheck
          autoCapitalize="sentences"
        />
      )}
    </div>
  );
}
