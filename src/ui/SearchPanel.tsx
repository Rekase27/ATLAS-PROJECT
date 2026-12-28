import { useDeferredValue, useEffect, useMemo, useRef } from 'react';
import type { NoteIndex } from '../notes/noteIndex';
import { noteTitle } from '../vault/tree';
import { Snippet } from './Snippet';

interface Props {
  index: NoteIndex;
  indexVersion: number;
  query: string;
  focusToken: number;
  onQuery: (q: string) => void;
  onOpen: (path: string) => void;
}

export function SearchPanel({ index, indexVersion, query, focusToken, onQuery, onOpen }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(query);
  const hits = useMemo(() => index.query(deferred), [index, deferred, indexVersion]);
  useEffect(() => {
    input.current?.focus();
  }, [focusToken]);

  return (
    <div className="panel" role="search">
      <input
        ref={input}
        type="search"
        className="panel-input"
        placeholder="Search notes"
        aria-label="Search notes"
        aria-describedby="search-tips"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
      />
      {deferred.trim() && (
        <p className="muted small pad-x" aria-live="polite" data-testid="search-count">
          {hits.length === 0 ? 'No results' : `${hits.length}${hits.length === 50 ? '+' : ''} result${hits.length === 1 ? '' : 's'}`}
        </p>
      )}
      {!deferred.trim() && (
        <p className="muted small pad-x search-tips" id="search-tips">
          Narrow it down with <code>tag:name</code>, <code>path:folder</code>, <code>"exact words"</code> or <code>-word</code> to leave out.
        </p>
      )}
      <ul className="results" aria-label="Search results">
        {hits.map((h) => (
          <li key={h.path}>
            <button type="button" className="result" onClick={() => onOpen(h.path)}>
              <span className="result-title">{noteTitle(h.path)}</span>
              {h.path.includes('/') && <span className="result-path">{h.path.slice(0, h.path.lastIndexOf('/'))}</span>}
              <Snippet snippet={h.snippet} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
