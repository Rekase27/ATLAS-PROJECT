import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface DialogProps {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Wider sheet for content that needs room, e.g. the Ask Claude panel and the comparison. */
  wide?: boolean;
}

/** Native <dialog> (focus trapping, Escape to close, accessible modal semantics). */
export function Dialog({ title, open, onClose, children, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    // The native 'close' event also fires when we close the dialog programmatically (e.g. moving
    // from one dialog to the next). Only report closes the user initiated while it was meant to be open.
    <dialog
      ref={ref}
      className={wide ? 'dialog wide' : 'dialog'}
      aria-label={title}
      onClose={() => {
        if (openRef.current) onClose();
      }}
    >
      <h2 className="dialog-title">{title}</h2>
      {children}
      {/* Last in the DOM so a dialog's own first control (or its autoFocus) keeps the initial focus. */}
      <button type="button" className="icon-btn dialog-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </dialog>
  );
}

export function PromptDialog(props: {
  title: string;
  label: string;
  /** One quiet line under the field. */
  hint?: string;
  open: boolean;
  initial?: string;
  confirmLabel: string;
  error?: string | null;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(props.initial ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  // Set the suggested name (e.g. "Untitled") and select it before the dialog is painted, so typing always replaces it.
  // Only when the dialog opens: a later change of the suggestion must never reset what the person is typing.
  const initialRef = useRef(props.initial);
  initialRef.current = props.initial;
  useLayoutEffect(() => {
    if (!props.open) return;
    const v = initialRef.current ?? '';
    setValue(v);
    const input = inputRef.current;
    if (input) {
      input.value = v;
      input.select();
    }
  }, [props.open]);
  return (
    <Dialog title={props.title} open={props.open} onClose={props.onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) props.onSubmit(value);
        }}
      >
        <label className="field">
          <span>{props.label}</span>
          <input
            ref={inputRef}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoCapitalize="sentences"
            autoCorrect="off"
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
          />
          {props.hint && <small className="field-hint">{props.hint}</small>}
        </label>
        {props.error && (
          <p role="alert" className="error-text">
            {props.error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!value.trim()}>
            {props.confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: ReactNode;
  open: boolean;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={props.title} open={props.open} onClose={props.onClose}>
      <p>{props.message}</p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={props.onClose} autoFocus>
          Cancel
        </button>
        <button type="button" className={props.destructive ? 'btn danger' : 'btn primary'} onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
