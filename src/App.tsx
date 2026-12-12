import { useCallback, useEffect, useState } from 'react';
import { matchShortcut, shortcutLabel, type Command } from './app/shortcuts';
import { useMediaQuery } from './app/useMediaQuery';
import { useVault } from './app/useVault';
import { FileExistsError } from './storage/types';
import { ConfirmDialog, PromptDialog } from './ui/Dialog';
import { FileTree } from './ui/FileTree';
import { Icon } from './ui/Icon';
import { Inspector } from './ui/Inspector';
import { NotePane } from './ui/NotePane';
import { SettingsPanel } from './ui/SettingsPanel';
import { noteTitle, toNotePath } from './vault/tree';
import type { NoteSnapshot } from './vault/vault';

const PREFS_KEY = 'atlas.ui.v1';
function loadPrefs(): { sidebar: boolean; inspector: boolean } {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return { sidebar: p.sidebar !== false, inspector: p.inspector === true };
  } catch {
    return { sidebar: true, inspector: false };
  }
}

export function App() {
  const { state, reload } = useVault();
  // ≤ 700 px: iPad Slide Over / narrow Split View → panes become overlays.
  const compact = useMediaQuery('(max-width: 700px)');
  const [prefs, setPrefs] = useState(loadPrefs);
  const [overlay, setOverlay] = useState<'sidebar' | 'inspector' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<NoteSnapshot | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'new' | 'trash' | 'settings' | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  useEffect(() => {
    if (!compact) setOverlay(null);
  }, [compact]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const vault = state.status === 'ready' ? state.vault : null;

  const openNote = useCallback(
    async (path: string) => {
      if (!vault) return;
      setSelected(path);
      setNoteError(null);
      if (compact) setOverlay(null);
      try {
        setNote(await vault.read(path));
      } catch (e) {
        setNote(null);
        setNoteError(e instanceof Error ? e.message : String(e));
      }
    },
    [vault, compact],
  );

  const toggle = useCallback(
    (pane: 'sidebar' | 'inspector') => {
      if (compact) setOverlay((o) => (o === pane ? null : pane));
      else setPrefs((p) => ({ ...p, [pane]: !p[pane] }));
    },
    [compact],
  );

  const run = useCallback(
    (cmd: Command) => {
      if (cmd === 'new-note') {
        setDialogError(null);
        setDialog('new');
      } else if (cmd === 'toggle-sidebar') toggle('sidebar');
      else if (cmd === 'toggle-inspector') toggle('inspector');
      else if (cmd === 'open-settings') setDialog('settings');
    },
    [toggle],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cmd = matchShortcut(e);
      if (cmd && !dialog) {
        e.preventDefault();
        run(cmd);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, dialog]);

  const createNote = async (input: string) => {
    if (!vault) return;
    try {
      const path = toNotePath(input);
      const created = await vault.create(path, `# ${noteTitle(path)}\n`);
      setDialog(null);
      await reload();
      await openNote(created.path);
    } catch (e) {
      setDialogError(e instanceof FileExistsError ? 'A note with that name already exists.' : e instanceof Error ? e.message : String(e));
    }
  };

  const trashNote = async () => {
    if (!vault || !note) return;
    try {
      await vault.trash(note.path);
      setToast(`Moved “${noteTitle(note.path)}” to Trash`);
      setNote(null);
      setSelected(null);
      await reload();
    } catch (e) {
      setToast(`Could not move to Trash: ${e instanceof Error ? e.message : String(e)}`);
    }
    setDialog(null);
  };

  if (state.status === 'loading') return <div className="splash">Opening vault…</div>;
  if (state.status === 'error')
    return (
      <div className="splash" role="alert">
        <h1>ATLAS could not open your vault</h1>
        <p>{state.message}</p>
      </div>
    );

  const sidebarVisible = compact ? overlay === 'sidebar' : prefs.sidebar;
  const inspectorVisible = compact ? overlay === 'inspector' : prefs.inspector;

  return (
    <div className={`app ${compact ? 'compact' : ''} ${sidebarVisible ? 'with-sidebar' : ''} ${inspectorVisible ? 'with-inspector' : ''}`}>
      <header className="toolbar">
        <button type="button" className="icon-btn" onClick={() => toggle('sidebar')} aria-label="Toggle sidebar" aria-pressed={sidebarVisible} title={`Sidebar (${shortcutLabel('toggle-sidebar')})`}>
          <Icon name="sidebar" />
        </button>
        <div className="toolbar-title">{note ? noteTitle(note.path) : 'ATLAS'}</div>
        <button type="button" className="icon-btn" onClick={() => run('new-note')} aria-label="New note" title={`New note (${shortcutLabel('new-note')})`}>
          <Icon name="plus" />
        </button>
        <button type="button" className="icon-btn" onClick={() => toggle('inspector')} aria-label="Toggle inspector" aria-pressed={inspectorVisible} title={`Inspector (${shortcutLabel('toggle-inspector')})`}>
          <Icon name="inspector" />
        </button>
        <button type="button" className="icon-btn" onClick={() => setDialog('settings')} aria-label="Settings" title={`Settings (${shortcutLabel('open-settings')})`}>
          <Icon name="gear" />
        </button>
      </header>

      {!state.persistent && (
        <div className="banner" role="alert" data-testid="temp-banner">
          {state.warning}
        </div>
      )}

      <div className="panes">
        {sidebarVisible && (
          <nav className="sidebar" aria-label="Vault">
            <div className="pane-head">
              <h2 className="pane-title">Notes</h2>
              {compact && (
                <button type="button" className="icon-btn" onClick={() => setOverlay(null)} aria-label="Close sidebar">
                  <Icon name="close" />
                </button>
              )}
            </div>
            {state.tree.length ? (
              <FileTree nodes={state.tree} selected={selected} onSelect={openNote} />
            ) : (
              <p className="muted pad">No notes yet.</p>
            )}
          </nav>
        )}
        <main className="main">
          <NotePane note={note} error={noteError} hasNotes={state.tree.length > 0} onNewNote={() => run('new-note')} onTrash={() => setDialog('trash')} />
        </main>
        {inspectorVisible && (
          <aside className="inspector" aria-label="Inspector">
            {compact && (
              <div className="pane-head">
                <span />
                <button type="button" className="icon-btn" onClick={() => setOverlay(null)} aria-label="Close inspector">
                  <Icon name="close" />
                </button>
              </div>
            )}
            <Inspector vault={state.vault} note={note} />
          </aside>
        )}
        {compact && overlay && <div className="scrim" onClick={() => setOverlay(null)} aria-hidden="true" />}
      </div>

      <PromptDialog
        title="New note"
        label="Name (use / for folders, e.g. Projects/Idea)"
        open={dialog === 'new'}
        initial=""
        confirmLabel="Create"
        error={dialogError}
        onSubmit={createNote}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        title="Move to Trash?"
        message={note ? `“${noteTitle(note.path)}” will be moved to the vault’s Trash. It is not deleted and can be recovered.` : ''}
        open={dialog === 'trash'}
        confirmLabel="Move to Trash"
        destructive
        onConfirm={trashNote}
        onClose={() => setDialog(null)}
      />
      <SettingsPanel open={dialog === 'settings'} onClose={() => setDialog(null)} />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
