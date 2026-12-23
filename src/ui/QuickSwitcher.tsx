import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { fuzzyScore } from '../search/fuzzy';
import { stripMd } from '../notes/links';
import { noteTitle } from '../vault/tree';
import { Dialog } from './Dialog';

interface Props {
  open: boolean;
  title?: string;
  paths: string[];
  recents: string[];
  onOpen: (path: string) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}

type Item = { kind: 'note'; path: string } | { kind: 'create'; name: string };

export function QuickSwitcher({ open, title = 'Open note', paths, recents, onOpen, onCreate, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
    }
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const q = query.trim();
    if (!q) {
      const recent = recents.filter((p) => paths.includes(p));
      const rest = paths.filter((p) => !recent.includes(p));
      return [...recent, ...rest].slice(0, 30).map((path) => ({ kind: 'note', path }));
    }
    const scored = paths
      .map((path) => {
        const byTitle = fuzzyScore(q, noteTitle(path));
        const byPath = fuzzyScore(q, stripMd(path));
        const score = Math.max(byTitle ? byTitle.score + 2 : -Infinity, byPath ? byPath.score : -Infinity);
        return { path, score };
      })
      .filter((s) => s.score > -Infinity)
      .sort((a, b) => b.score - a.score)
      .slice(0, 30);
    const list: Item[] = scored.map((s) => ({ kind: 'note', path: s.path }));
    const exact = paths.some((p) => noteTitle(p).toLowerCase() === q.toLowerCase() || stripMd(p).toLowerCase() === q.toLowerCase());
    if (!exact) list.push({ kind: 'create', name: q });
    return list;
  }, [query, paths, recents]);

  useEffect(() => setActive(0), [query]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === 'note') onOpen(item.path);
    else onCreate(item.name);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(items[active]);
    }
  };

  return (
    <Dialog title={title} open={open} onClose={onClose}>
      <input
        className="panel-input"
        autoFocus
        placeholder="Type a note name"
        aria-label="Note name"
        role="combobox"
        aria-expanded="true"
        aria-controls="switcher-list"
        aria-activedescendant={items[active] ? `switcher-${active}` : undefined}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <ul id="switcher-list" role="listbox" className="switcher-list" aria-label="Matching notes">
        {items.map((it, i) => (
          <li
            key={it.kind === 'note' ? it.path : `create:${it.name}`}
            id={`switcher-${i}`}
            role="option"
            aria-selected={i === active}
            className={i === active ? 'switcher-item active' : 'switcher-item'}
            // Only a pointer that moves picks a row: a list redrawn under a resting pointer (while typing) must not
            // steal the highlight from the best match, or Enter opens the wrong note.
            onMouseMove={() => {
              if (active !== i) setActive(i);
            }}
            onClick={() => choose(it)}
          >
            {it.kind === 'note' ? (
              <>
                <span className="result-title">{noteTitle(it.path)}</span>
                {it.path.includes('/') && <span className="result-path">{it.path.slice(0, it.path.lastIndexOf('/'))}</span>}
              </>
            ) : (
              <span className="result-title">Create “{it.name}”</span>
            )}
          </li>
        ))}
        {items.length === 0 && <li className="muted small pad-x">No notes yet.</li>}
      </ul>
    </Dialog>
  );
}
