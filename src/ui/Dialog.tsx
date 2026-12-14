import { useEffect, useRef, useState, type ReactNode } from 'react';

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
    </dialog>
  );
}

export function PromptDialog(props: {
  title: string;
  label: string;
  open: boolean;
  initial?: string;
  confirmLabel: string;
  error?: string | null;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(props.initial ?? '');
  useEffect(() => {
    if (props.open) setValue(props.initial ?? '');
  }, [props.open, props.initial]);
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
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoCapitalize="sentences"
            autoCorrect="off"
            spellCheck={false}
          />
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
