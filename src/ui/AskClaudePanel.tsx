import { useEffect, useMemo, useRef, useState } from 'react';
import { buildMessage, countWords, LONG_MESSAGE_WORDS, STARTERS, type StarterId } from '../ai/bundle';
import { linkedCandidates } from '../ai/context';
import type { AskTarget } from '../ai/target';
import { ShareNeedsTapError } from '../backup/deliver';
import { stripMd } from '../notes/links';
import type { NoteIndex } from '../notes/noteIndex';
import { fuzzyScore } from '../search/fuzzy';
import { noteTitle } from '../vault/tree';
import type { Vault } from '../vault/vault';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { plural } from './format';

export const SHARE_TOAST = "Sent — paste Claude's reply back here if it rewrote a note";
export const COPY_TOAST = "Copied — paste it into the Claude app, then paste Claude's reply back here if it rewrote a note";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const folderOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

interface Props {
  open: boolean;
  /** Notes selected when the panel opens: the open note, or none. Never more. */
  initial: string[];
  index: NoteIndex;
  vault: Vault;
  target: AskTarget;
  onClose: () => void;
  onToast: (msg: string) => void;
  /** Called after a successful hand-off with the notes that were sent. */
  onSent: (paths: string[]) => void;
}

/** Picks notes and a request, shows exactly what will be sent, and hands it to the Claude app. */
export function AskClaudePanel({ open, initial, index, vault, target, onClose, onToast, onSent }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [contents, setContents] = useState<Record<string, string>>({});
  const [request, setRequest] = useState('');
  const [starter, setStarter] = useState<StarterId | null>(null);
  const [wantRewrite, setWantRewrite] = useState(false);
  const [query, setQuery] = useState('');
  const [linkedOpen, setLinkedOpen] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestRef = useRef<HTMLTextAreaElement>(null);

  const load = async (paths: string[]) => {
    const read = await Promise.all(
      paths.map(async (p) => {
        try {
          return [p, (await vault.read(p)).content] as const;
        } catch (e) {
          setError(`Could not read “${noteTitle(p)}”: ${errMsg(e)}`);
          return null;
        }
      }),
    );
    const ok = read.filter((r): r is readonly [string, string] => r !== null);
    setContents((c) => ({ ...c, ...Object.fromEntries(ok) }));
    return ok.map(([p]) => p);
  };

  useEffect(() => {
    if (!open) return;
    setSelected([]);
    setContents({});
    setRequest('');
    setStarter(null);
    setWantRewrite(false);
    setQuery('');
    setLinkedOpen(false);
    setTicked(new Set());
    setError(null);
    void load(initial).then(setSelected);
    // Start in the request box (not on the first ✕, where a key press would remove the note).
    requestAnimationFrame(() => requestRef.current?.focus());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the panel opens
  }, [open]);

  const add = async (paths: string[]) => {
    const fresh = paths.filter((p) => !selected.includes(p));
    const ok = await load(fresh);
    setSelected((s) => [...s, ...ok.filter((p) => !s.includes(p))]);
  };
  const remove = (p: string) => setSelected((s) => s.filter((x) => x !== p));

  // Improve writing (format R) only makes sense for exactly one note.
  const single = selected.length === 1;
  const rewrite = single && wantRewrite;
  useEffect(() => {
    if (single) return;
    setWantRewrite(false);
    if (starter === 'improve') {
      setStarter(null);
      setRequest((r) => (r === STARTERS.find((x) => x.id === 'improve')!.text ? '' : r));
    }
  }, [single, starter]);

  const message = useMemo(
    () => buildMessage(request, selected.map((path) => ({ path, content: contents[path] ?? '' })), rewrite),
    [request, selected, contents, rewrite],
  );
  const words = useMemo(() => countWords(message), [message]);
  const ready = request.trim() !== '' && selected.length > 0;

  const matches = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return index.paths
      .filter((p) => !selected.includes(p))
      .map((p) => {
        const t = fuzzyScore(q, noteTitle(p));
        const f = fuzzyScore(q, stripMd(p));
        return { p, score: Math.max(t ? t.score + 2 : -Infinity, f ? f.score : -Infinity) };
      })
      .filter((m) => m.score > -Infinity)
      .sort((a, b) => b.score - a.score || a.p.localeCompare(b.p))
      .slice(0, 8)
      .map((m) => m.p);
  }, [query, index, selected]);

  const linked = useMemo(() => (linkedOpen ? linkedCandidates(index, selected) : []), [linkedOpen, index, selected]);

  const chooseStarter = (id: StarterId) => {
    const s = STARTERS.find((x) => x.id === id)!;
    setStarter(id);
    setRequest(s.text);
    if (s.rewrite) setWantRewrite(true);
    requestRef.current?.focus();
  };

  const send = async (how: 'share' | 'copy') => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (how === 'share') {
        if ((await target.share(message)) === 'cancelled') return;
        onToast(SHARE_TOAST);
      } else {
        await target.copy(message);
        onToast(COPY_TOAST);
      }
      onSent(selected);
      onClose();
    } catch (e) {
      setError(e instanceof ShareNeedsTapError ? 'Tap Send to Claude again to open the Share sheet' : `Could not hand this over: ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Ask Claude" open={open} onClose={onClose} wide>
      <p className="muted ask-lede">You choose exactly which notes Claude sees. ATLAS hands them to the Claude app; it sends nothing by itself.</p>

      <section className="ask-section" aria-labelledby="ask-notes-heading">
        <h3 id="ask-notes-heading">Notes Claude will see</h3>
        {selected.length > 0 ? (
          <ul className="ask-notes" data-testid="ask-selected">
            {selected.map((p) => (
              <li key={p}>
                <span className="ask-note-name">{noteTitle(p)}</span>
                {folderOf(p) && <span className="muted ask-note-folder">{folderOf(p)}</span>}
                <button type="button" className="icon-btn" aria-label={`Remove ${noteTitle(p)}`} onClick={() => remove(p)}>
                  <Icon name="close" size={18} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No notes selected yet.</p>
        )}
        <p className="ask-summary" data-testid="ask-summary">
          {plural(selected.length, 'note')} · about {words.toLocaleString('en-US')} words
        </p>

        <label className="field">
          <span>Find a note to add</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
        </label>
        {matches.length > 0 && (
          <ul className="ask-matches">
            {matches.map((p) => (
              <li key={p}>
                <button
                  type="button"
                  className="ask-match"
                  aria-label={`Add ${noteTitle(p)}`}
                  onClick={() => {
                    setQuery('');
                    void add([p]);
                  }}
                >
                  <Icon name="plus" size={18} />
                  <span>{noteTitle(p)}</span>
                  {folderOf(p) && <span className="muted">{folderOf(p)}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {query.trim() !== '' && matches.length === 0 && <p className="muted">No other notes match.</p>}

        <button type="button" className="btn" disabled={selected.length === 0} aria-expanded={linkedOpen} onClick={() => setLinkedOpen((o) => !o)}>
          Add linked notes
        </button>
        {linkedOpen && selected.length > 0 && (
          <fieldset className="ask-linked">
            <legend>Notes linked to your selection</legend>
            {linked.length === 0 ? (
              <p className="muted">No other linked notes.</p>
            ) : (
              <>
                {linked.map((p) => (
                  <label key={p} className="ask-check">
                    <input
                      type="checkbox"
                      checked={ticked.has(p)}
                      onChange={(e) =>
                        setTicked((t) => {
                          const n = new Set(t);
                          if (e.target.checked) n.add(p);
                          else n.delete(p);
                          return n;
                        })
                      }
                    />
                    <span>{noteTitle(p)}</span>
                  </label>
                ))}
                <button
                  type="button"
                  className="btn"
                  disabled={ticked.size === 0}
                  onClick={() => {
                    void add(linked.filter((p) => ticked.has(p)));
                    setTicked(new Set());
                    setLinkedOpen(false);
                  }}
                >
                  Add selected
                </button>
              </>
            )}
          </fieldset>
        )}
      </section>

      <section className="ask-section" aria-labelledby="ask-request-heading">
        <h3 id="ask-request-heading">What should Claude do?</h3>
        <div className="ask-starters" role="group" aria-label="Starters">
          {STARTERS.filter((s) => s.id !== 'improve' || single).map((s) => (
            <button key={s.id} type="button" className="starter" aria-pressed={starter === s.id} onClick={() => chooseStarter(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Your request</span>
          <textarea
            ref={requestRef}
            rows={3}
            value={request}
            onChange={(e) => {
              setRequest(e.target.value);
              if (!e.target.value.trim()) setStarter(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send(target.canShare() ? 'share' : 'copy');
              }
            }}
          />
        </label>
        {single && (
          <label className="ask-check">
            <input type="checkbox" checked={wantRewrite} onChange={(e) => setWantRewrite(e.target.checked)} />
            <span>Ask Claude to send back the full rewritten note</span>
          </label>
        )}
      </section>

      <details className="ask-preview">
        <summary>What will be sent</summary>
        <pre data-testid="ask-preview">{message}</pre>
      </details>

      {words > LONG_MESSAGE_WORDS && (
        <p className="ask-warning" role="status">
          This is long (over 60,000 words) and may not fit in one Claude message. You can still send it.
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {!ready && (
        <p className="muted ask-hint" id="ask-hint">
          Write a request and pick at least one note
        </p>
      )}

      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={target.canShare() ? 'btn' : 'btn primary'} disabled={!ready || busy} aria-describedby={ready ? undefined : 'ask-hint'} onClick={() => void send('copy')}>
          Copy
        </button>
        {target.canShare() && (
          <button type="button" className="btn primary" disabled={!ready || busy} aria-describedby={ready ? undefined : 'ask-hint'} onClick={() => void send('share')}>
            Send to Claude
          </button>
        )}
      </div>
    </Dialog>
  );
}
