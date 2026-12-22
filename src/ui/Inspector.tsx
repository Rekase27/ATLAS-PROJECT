import { useEffect, useMemo, useState } from 'react';
import type { NoteIndex } from '../notes/noteIndex';
import type { FileStat } from '../storage/types';
import { noteTitle } from '../vault/tree';
import { Snippet } from './Snippet';
import type { NoteSnapshot, Vault } from '../vault/vault';

function words(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

interface Props {
  vault: Vault;
  index: NoteIndex;
  note: NoteSnapshot | null;
  indexVersion: number;
  onOpen: (path: string) => void;
}

export function Inspector({ vault, index, note, indexVersion, onOpen }: Props) {
  const [stat, setStat] = useState<FileStat | null>(null);
  const path = note?.path ?? null;
  const wordCount = useMemo(() => words(note?.content ?? ''), [note?.content]);
  const mentions = useMemo(() => (path ? index.unlinkedMentions(path) : []), [index, path, indexVersion]);
  useEffect(() => {
    setStat(null);
    if (note) vault.storage.stat(note.path).then(setStat, () => setStat(null));
  }, [vault, note]);

  if (!note) {
    return (
      <div className="inspector-body">
        <h2 className="pane-title">Info</h2>
        <p className="muted">No note selected.</p>
      </div>
    );
  }
  const entry = index.get(note.path);
  const outgoing = index.outgoing(note.path);
  const backlinks = index.backlinks(note.path);
  const relationsOut = index.relationsFrom(note.path);
  const relationsIn = index.relationsTo(note.path);
  const fm = entry?.parsed.frontmatter ?? {};
  const fmErrors = entry?.parsed.frontmatterErrors ?? [];

  return (
    <div className="inspector-body">
      <h2 className="pane-title">Info</h2>
      <dl className="props">
        <dt>Path</dt>
        <dd className="mono">{note.path}</dd>
        <dt>Words</dt>
        <dd>{wordCount}</dd>
        <dt>Size</dt>
        <dd>{stat ? `${stat.size} B` : '—'}</dd>
        <dt>Modified</dt>
        <dd>{stat && stat.modified ? new Date(stat.modified).toLocaleString() : '—'}</dd>
      </dl>

      {(Object.keys(fm).length > 0 || fmErrors.length > 0) && (
        <>
          <h2 className="pane-title">Properties</h2>
          <dl className="props" data-testid="properties">
            {Object.entries(fm).map(([k, v]) => (
              <div key={k} style={{ display: 'contents' }}>
                <dt>{k}</dt>
                <dd>{Array.isArray(v) ? v.join(', ') : v}</dd>
              </div>
            ))}
          </dl>
          {fmErrors.map((e) => (
            <p key={e} className="error-text small">
              {e}
            </p>
          ))}
        </>
      )}

      {entry && entry.parsed.tags.length > 0 && (
        <>
          <h2 className="pane-title">Tags</h2>
          <p className="chips">
            {entry.parsed.tags.map((t) => (
              <span key={t} className="chip">
                #{t}
              </span>
            ))}
          </p>
        </>
      )}

      <h2 className="pane-title">Relationships ({relationsOut.length + relationsIn.length})</h2>
      {relationsOut.length + relationsIn.length ? (
        <ul className="link-list" data-testid="relations">
          {relationsOut.map((r, i) => (
            <li key={`out-${i}`}>
              {r.to ? (
                <button type="button" className="link-btn" onClick={() => onOpen(r.to!)}>
                  {r.name} → {noteTitle(r.to)}
                </button>
              ) : (
                <span className="unresolved-text" title="No note with this name yet">
                  {r.name} → {r.target}
                </span>
              )}
            </li>
          ))}
          {relationsIn.map((r, i) => (
            <li key={`in-${i}`}>
              <button type="button" className="link-btn" onClick={() => onOpen(r.from)}>
                {r.name} ← {noteTitle(r.from)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None. Add one as a property, e.g. supports: [[Note]].</p>
      )}

      <h2 className="pane-title">Backlinks ({backlinks.length})</h2>
      {backlinks.length ? (
        <ul className="link-list" data-testid="backlinks">
          {backlinks.map((p) => (
            <li key={p}>
              <button type="button" className="link-btn" onClick={() => onOpen(p)}>
                {noteTitle(p)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No notes link here.</p>
      )}

      <h2 className="pane-title">Outgoing links ({outgoing.length})</h2>
      {outgoing.length ? (
        <ul className="link-list" data-testid="outgoing">
          {outgoing.map((l, i) => (
            <li key={`${l.target}-${i}`}>
              {l.to ? (
                <button type="button" className="link-btn" onClick={() => onOpen(l.to!)}>
                  {noteTitle(l.to)}
                </button>
              ) : (
                <span className="unresolved-text" title="No note with this name yet">
                  {l.target}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No links.</p>
      )}

      <h2 className="pane-title">Unlinked mentions ({mentions.length})</h2>
      {mentions.length ? (
        <ul className="link-list" data-testid="mentions">
          {mentions.map((m) => (
            <li key={m.path} className="mention">
              <button type="button" className="link-btn" onClick={() => onOpen(m.path)}>
                {noteTitle(m.path)}
              </button>
              <span className="muted small">
                {' '}
                ×{m.count}
              </span>
              <div className="small muted">
                <Snippet snippet={m.snippet} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No other note mentions “{noteTitle(note.path)}” without linking.</p>
      )}

      {entry && entry.parsed.headings.length > 0 && (
        <>
          <h2 className="pane-title">Outline</h2>
          <ul className="outline">
            {entry.parsed.headings.map((h, i) => (
              <li key={i} style={{ paddingLeft: `${(h.level - 1) * 12}px` }}>
                {h.text}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
