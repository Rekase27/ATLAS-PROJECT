import { useEffect, useRef, type MutableRefObject } from 'react';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';

/** What the surrounding Editor can do with the big editor. */
export interface BigEditorApi {
  /** Inserts a block at the caret (or the end before the caret was placed), on lines of its own. */
  insert: (block: string) => void;
}

interface Props {
  initial: string;
  onChange: (text: string) => void;
  onBlur: () => void;
  apiRef: MutableRefObject<BigEditorApi | null>;
  /** Images pasted or dropped; the editor places the caret first, then hands the files over. */
  onImages?: ((files: File[]) => void) | undefined;
  imagesIn: (list: FileList | null | undefined) => File[];
}

/**
 * Source editor for very long notes (CodeMirror 6). Unlike a <textarea>, it lays out only the lines on screen, so a
 * note of half a million characters opens at once. Loaded on demand: only notes over the size limit use it.
 */
export default function BigEditor({ initial, onChange, onBlur, apiRef, onImages, imagesIn }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef({ onChange, onBlur, onImages, imagesIn });
  latest.current = { onChange, onBlur, onImages, imagesIn };

  useEffect(() => {
    let placed = false;
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Note text', spellcheck: 'true', autocapitalize: 'sentences', autocorrect: 'on' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) latest.current.onChange(u.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            focus: () => {
              placed = true;
            },
            blur: () => {
              latest.current.onBlur();
            },
            paste: (e) => {
              const files = latest.current.imagesIn(e.clipboardData?.files);
              if (!files.length || !latest.current.onImages) return false;
              e.preventDefault();
              latest.current.onImages(files);
              return true;
            },
            drop: (e, v) => {
              const files = latest.current.imagesIn(e.dataTransfer?.files);
              if (!files.length || !latest.current.onImages) return false;
              e.preventDefault();
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
              if (pos !== null) {
                v.dispatch({ selection: EditorSelection.cursor(pos) });
                placed = true;
              }
              latest.current.onImages(files);
              return true;
            },
          }),
        ],
      }),
    });
    apiRef.current = {
      insert(block) {
        const doc = view.state.doc;
        const sel = view.state.selection.main;
        const from = placed ? sel.from : doc.length;
        const to = placed ? sel.to : doc.length;
        const before = from > 0 && doc.sliceString(from - 1, from) !== '\n' ? '\n' : '';
        const after = to < doc.length && doc.sliceString(to, to + 1) !== '\n' ? '\n' : '';
        const caret = from + before.length + block.length;
        view.dispatch({ changes: { from, to, insert: `${before}${block}${after}` }, selection: EditorSelection.cursor(caret), scrollIntoView: true });
        view.focus();
      },
    };
    return () => {
      apiRef.current = null;
      view.destroy();
    };
    // The note's text is read once: this editor is remounted for every note (key={path}).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div className="editor-input big-editor" ref={host} data-testid="big-editor" />;
}
