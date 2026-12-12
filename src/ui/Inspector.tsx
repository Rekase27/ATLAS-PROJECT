import { useEffect, useState } from 'react';
import type { Vault, NoteSnapshot } from '../vault/vault';
import type { FileStat } from '../storage/types';

function words(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

export function Inspector({ vault, note }: { vault: Vault; note: NoteSnapshot | null }) {
  const [stat, setStat] = useState<FileStat | null>(null);
  useEffect(() => {
    setStat(null);
    if (note) vault.storage.stat(note.path).then(setStat, () => setStat(null));
  }, [vault, note]);

  return (
    <div className="inspector-body">
      <h2 className="pane-title">Info</h2>
      {note ? (
        <dl className="props">
          <dt>Path</dt>
          <dd className="mono">{note.path}</dd>
          <dt>Words</dt>
          <dd>{words(note.content)}</dd>
          <dt>Characters</dt>
          <dd>{note.content.length}</dd>
          <dt>Size</dt>
          <dd>{stat ? `${stat.size} B` : '—'}</dd>
          <dt>Modified</dt>
          <dd>{stat && stat.modified ? new Date(stat.modified).toLocaleString() : '—'}</dd>
        </dl>
      ) : (
        <p className="muted">No note selected.</p>
      )}
      <h2 className="pane-title">Links</h2>
      <p className="muted">Backlinks and relationships arrive in Milestones 3–6.</p>
    </div>
  );
}
