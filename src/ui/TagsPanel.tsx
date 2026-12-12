import { useMemo } from 'react';
import type { NoteIndex } from '../notes/noteIndex';
import { noteTitle } from '../vault/tree';
import { Icon } from './Icon';

interface Props {
  index: NoteIndex;
  indexVersion: number;
  selected: string | null;
  onSelect: (tag: string | null) => void;
  onOpen: (path: string) => void;
}

export function TagsPanel({ index, indexVersion, selected, onSelect, onOpen }: Props) {
  const tags = useMemo(() => index.tags(), [index, indexVersion]);
  if (selected) {
    const notes = tags.get(selected) ?? [];
    return (
      <div className="panel">
        <button type="button" className="back-btn" onClick={() => onSelect(null)}>
          <span className="flip">
            <Icon name="chevron" size={14} />
          </span>
          All tags
        </button>
        <h3 className="tag-heading">
          #{selected} <span className="muted small">({notes.length})</span>
        </h3>
        <ul className="results" aria-label={`Notes tagged ${selected}`}>
          {notes.map((p) => (
            <li key={p}>
              <button type="button" className="result" onClick={() => onOpen(p)}>
                <span className="result-title">{noteTitle(p)}</span>
                {p.includes('/') && <span className="result-path">{p.slice(0, p.lastIndexOf('/'))}</span>}
              </button>
            </li>
          ))}
        </ul>
        {notes.length === 0 && <p className="muted small pad-x">No notes carry this tag any more.</p>}
      </div>
    );
  }
  return (
    <div className="panel">
      {tags.size === 0 ? (
        <p className="muted small pad-x">No tags yet. Add #tags in notes or a tags: list in frontmatter.</p>
      ) : (
        <ul className="results" aria-label="Tags">
          {[...tags.entries()].map(([t, paths]) => (
            <li key={t}>
              <button type="button" className="result tag-row" onClick={() => onSelect(t)}>
                <span className="result-title">#{t}</span>
                <span className="count">{paths.length}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
