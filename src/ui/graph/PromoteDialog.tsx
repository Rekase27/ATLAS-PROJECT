import { useMemo, useState } from 'react';
import { addRelation } from '../../graph/promote';
import { noteTitle } from '../../vault/tree';
import { Dialog } from '../Dialog';

interface Props {
  open: boolean;
  /** The note that will receive the property, as read when the dialog opened. */
  from: string;
  content: string;
  to: string;
  /** How the target is written inside [[ ]]. */
  linkText: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}

/** Turns a visual canvas connection into a named relationship in the source note's properties. */
export function PromoteDialog(p: Props) {
  const [name, setName] = useState('related');
  // Reset while rendering (not in an effect): an effect runs after the dialog is already shown,
  // so anything typed in that gap would be wiped.
  const [wasOpen, setWasOpen] = useState(p.open);
  if (p.open !== wasOpen) {
    setWasOpen(p.open);
    if (p.open) setName('related');
  }
  const result = useMemo(() => addRelation(p.content, name.trim(), p.linkText), [p.content, name, p.linkText]);
  return (
    <Dialog title="Make relationship" open={p.open} onClose={p.onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (result.ok) p.onSubmit(name.trim());
        }}
      >
        <p className="small">
          Adds a relationship from “{noteTitle(p.from)}” to “{noteTitle(p.to)}” to the properties at the top of “{noteTitle(p.from)}”. The
          canvas connection stays as it is.
        </p>
        <label className="field">
          <span>Relationship name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </label>
        {result.ok ? (
          <>
            <p className="muted small">This will be added to {noteTitle(p.from)}:</p>
            <pre className="promote-preview" data-testid="promote-preview">
              {result.line}
            </pre>
          </>
        ) : (
          <p role="alert" className="error-text">
            {result.reason}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={p.onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!result.ok}>
            Add relationship
          </button>
        </div>
      </form>
    </Dialog>
  );
}
