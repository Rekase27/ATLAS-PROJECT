import { useCallback, useEffect, useRef, useState } from 'react';
import { matchShortcut, shortcutLabel, type Command } from './app/shortcuts';
import { useMediaQuery } from './app/useMediaQuery';
import { useVault } from './app/useVault';
import { stripMd } from './notes/links';
import { NoteIndex } from './notes/noteIndex';
import { applyRename, planRename, type RenamePlan } from './notes/rename';
import { normalizePath } from './storage/paths';
import { FileExistsError } from './storage/types';
import { ConfirmDialog, Dialog, PromptDialog } from './ui/Dialog';
import { FileTree } from './ui/FileTree';
import { Icon } from './ui/Icon';
import { Inspector } from './ui/Inspector';
import { NotePane, type ViewMode } from './ui/NotePane';
import { QuickSwitcher } from './ui/QuickSwitcher';
import { SearchPanel } from './ui/SearchPanel';
import { SettingsPanel } from './ui/SettingsPanel';
import { TagsPanel } from './ui/TagsPanel';
import { noteTitle, toNotePath } from './vault/tree';
import type { NoteSnapshot } from './vault/vault';

const PREFS_KEY = 'atlas.ui.v1';
interface Prefs {
  sidebar: boolean;
  inspector: boolean;
  mode: ViewMode;
}
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return { sidebar: p.sidebar !== false, inspector: p.inspector === true, mode: p.mode === 'preview' ? 'preview' : 'edit' };
  } catch {
    return { sidebar: true, inspector: false, mode: 'edit' };
  }
}

type DialogName = 'new' | 'trash' | 'settings' | 'rename' | 'rename-confirm' | 'create-link' | 'switcher' | null;
type SidebarTab = 'files' | 'search' | 'tags';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const { state, reload } = useVault();
  const compact = useMediaQuery('(max-width: 700px)');
  const [prefs, setPrefs] = useState(loadPrefs);
  const [overlay, setOverlay] = useState<'sidebar' | 'inspector' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<NoteSnapshot | null>(null);
  const [openId, setOpenId] = useState(0);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [index, setIndex] = useState<NoteIndex | null>(null);
  const [indexVersion, setIndexVersion] = useState(0);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('files');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocus, setSearchFocus] = useState(0);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [renamePlan, setRenamePlan] = useState<RenamePlan | null>(null);
  const [linkTarget, setLinkTarget] = useState('');
  const flushRef = useRef<(() => Promise<void>) | null>(null);

  const vault = state.status === 'ready' ? state.vault : null;

  useEffect(() => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)), [prefs]);
  useEffect(() => {
    if (!compact) setOverlay(null);
  }, [compact]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const rebuildIndex = useCallback(async () => {
    if (!vault) return 0;
    const built = await NoteIndex.build(vault);
    setIndex(built);
    setIndexVersion((v) => v + 1);
    return built.paths.length;
  }, [vault]);

  useEffect(() => {
    void rebuildIndex();
  }, [rebuildIndex]);

  const bumpIndex = () => setIndexVersion((v) => v + 1);

  const openNote = useCallback(
    async (path: string) => {
      if (!vault) return;
      await flushRef.current?.();
      setSelected(path);
      setNoteError(null);
      if (compact) setOverlay(null);
      try {
        setNote(await vault.read(path));
        setOpenId((n) => n + 1);
        setRecents((r) => [path, ...r.filter((p) => p !== path)].slice(0, 20));
      } catch (e) {
        setNote(null);
        setNoteError(errMsg(e));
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

  const setMode = useCallback(async (mode: ViewMode) => {
    await flushRef.current?.();
    setPrefs((p) => ({ ...p, mode }));
  }, []);

  const showSidebarTab = useCallback(
    (tab: SidebarTab) => {
      setSidebarTab(tab);
      if (compact) setOverlay('sidebar');
      else setPrefs((p) => ({ ...p, sidebar: true }));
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
      else if (cmd === 'toggle-mode') void setMode(prefs.mode === 'edit' ? 'preview' : 'edit');
      else if (cmd === 'quick-open') setDialog('switcher');
      else if (cmd === 'search') {
        showSidebarTab('search');
        setSearchFocus((n) => n + 1);
      }
    },
    [toggle, setMode, prefs.mode, showSidebarTab],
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

  // ── Note operations ──────────────────────────────────────────────

  const createNoteAt = async (input: string): Promise<boolean> => {
    if (!vault) return false;
    try {
      const path = toNotePath(input);
      const content = `# ${noteTitle(path)}\n`;
      const created = await vault.create(path, content);
      index?.update(created.path, content, created.hash);
      bumpIndex();
      setDialog(null);
      await reload();
      await openNote(created.path);
      return true;
    } catch (e) {
      setDialogError(e instanceof FileExistsError ? 'A note with that name already exists.' : errMsg(e));
      return false;
    }
  };

  const trashNote = async () => {
    if (!vault || !note) return;
    try {
      await flushRef.current?.();
      await vault.trash(note.path);
      index?.remove(note.path);
      bumpIndex();
      setRecents((r) => r.filter((p) => p !== note.path));
      setToast(`Moved “${noteTitle(note.path)}” to Trash`);
      setNote(null);
      setSelected(null);
      await reload();
    } catch (e) {
      setToast(`Could not move to Trash: ${errMsg(e)}`);
    }
    setDialog(null);
  };

  const startRename = async (value: string) => {
    if (!vault || !note || !index) return;
    try {
      const to = normalizePath(toNotePath(value));
      if (to === note.path) return setDialog(null);
      if (await vault.storage.exists(to)) return setDialogError('A note with that name already exists.');
      await flushRef.current?.();
      const plan = planRename(index, note.path, to);
      setRenamePlan(plan);
      if (plan.affected.length) setDialog('rename-confirm');
      else await finishRename(plan, false);
    } catch (e) {
      setDialogError(errMsg(e));
    }
  };

  const finishRename = async (plan: RenamePlan, updateLinks: boolean) => {
    if (!vault || !index) return;
    try {
      const res = await applyRename(vault, index, plan, updateLinks);
      setDialog(null);
      await reload();
      await rebuildIndex();
      await openNote(plan.to);
      const parts = [`Renamed to “${noteTitle(plan.to)}”`];
      if (updateLinks) parts.push(`${res.updated.length} note(s) updated`);
      setToast(parts.join(' · '));
      if (res.conflicts.length || res.failed.length) {
        setBanner(
          [
            ...res.conflicts.map((c) => `“${c.path}” changed during rename; its link update was saved as “${c.conflictPath}”.`),
            ...res.failed.map((f) => `Could not update links in “${f.path}”: ${f.error}`),
          ].join(' '),
        );
      }
    } catch (e) {
      setDialogError(errMsg(e));
      setDialog('rename');
    }
  };

  const onSaved = useCallback(
    (path: string, content: string, hash: string) => {
      index?.update(path, content, hash);
      bumpIndex();
      setNote((n) => (n && n.path === path ? { path, content, hash } : n));
    },
    [index],
  );

  const onConflict = useCallback(
    async (path: string, conflictPath: string) => {
      setBanner(
        `“${noteTitle(path)}” was changed somewhere else while you were editing. The original was kept, and your version was saved as “${noteTitle(conflictPath)}”, which is now open.`,
      );
      await reload();
      await rebuildIndex();
      await openNote(conflictPath);
    },
    [reload, rebuildIndex, openNote],
  );

  // ── Render ───────────────────────────────────────────────────────

  if (state.status === 'loading') return <div className="splash">Opening vault…</div>;
  if (state.status === 'error')
    return (
      <div className="splash" role="alert">
        <h1>ATLAS could not open your vault</h1>
        <p>{state.message}</p>
      </div>
    );
  if (!index) return <div className="splash">Indexing notes…</div>;

  const sidebarVisible = compact ? overlay === 'sidebar' : prefs.sidebar;
  const inspectorVisible = compact ? overlay === 'inspector' : prefs.inspector;
  const otherNotes = renamePlan ? renamePlan.affected.filter((a) => a.path !== renamePlan.from) : [];
  const linkCount = renamePlan ? renamePlan.affected.reduce((n, a) => n + a.links, 0) : 0;

  return (
    <div className={`app ${compact ? 'compact' : ''}`}>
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
      {banner && (
        <div className="banner" role="alert" data-testid="conflict-banner">
          <span>{banner}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setBanner(null)}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <div className="panes">
        {sidebarVisible && (
          <nav className="sidebar" aria-label="Vault">
            <div className="pane-head">
              <div className="tabs" role="tablist" aria-label="Sidebar view">
                {(['files', 'search', 'tags'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={sidebarTab === t}
                    className={sidebarTab === t ? 'tab active' : 'tab'}
                    onClick={() => {
                      setSidebarTab(t);
                      if (t === 'search') setSearchFocus((n) => n + 1);
                    }}
                  >
                    {t === 'files' ? 'Files' : t === 'search' ? 'Search' : 'Tags'}
                  </button>
                ))}
              </div>
              {compact && (
                <button type="button" className="icon-btn" onClick={() => setOverlay(null)} aria-label="Close sidebar">
                  <Icon name="close" />
                </button>
              )}
            </div>
            {sidebarTab === 'files' &&
              (state.tree.length ? <FileTree nodes={state.tree} selected={selected} onSelect={openNote} /> : <p className="muted pad">No notes yet.</p>)}
            {sidebarTab === 'search' && (
              <SearchPanel index={index} indexVersion={indexVersion} query={searchQuery} focusToken={searchFocus} onQuery={setSearchQuery} onOpen={openNote} />
            )}
            {sidebarTab === 'tags' && <TagsPanel index={index} indexVersion={indexVersion} selected={selectedTag} onSelect={setSelectedTag} onOpen={openNote} />}
          </nav>
        )}
        <main className="main">
          <NotePane
            vault={state.vault}
            note={note}
            error={noteError}
            hasNotes={state.tree.length > 0}
            mode={prefs.mode}
            openId={openId}
            flushRef={flushRef}
            resolver={index.resolver}
            onMode={setMode}
            onNewNote={() => run('new-note')}
            onTrash={() => setDialog('trash')}
            onRename={() => {
              setDialogError(null);
              setDialog('rename');
            }}
            onOpen={openNote}
            onCreateLink={(t) => {
              setLinkTarget(t);
              setDialogError(null);
              setDialog('create-link');
            }}
            onTag={(t) => {
              setSelectedTag(t);
              showSidebarTab('tags');
            }}
            onSaved={onSaved}
            onConflict={onConflict}
          />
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
            <Inspector vault={state.vault} index={index} note={note} indexVersion={indexVersion} onOpen={openNote} />
          </aside>
        )}
        {compact && overlay && <div className="scrim" onClick={() => setOverlay(null)} aria-hidden="true" />}
      </div>

      <PromptDialog title="New note" label="Name (use / for folders, e.g. Projects/Idea)" open={dialog === 'new'} initial="" confirmLabel="Create" error={dialogError} onSubmit={createNoteAt} onClose={() => setDialog(null)} />
      <PromptDialog
        title="Rename or move note"
        label="New name (use / for folders)"
        open={dialog === 'rename'}
        initial={note ? stripMd(note.path) : ''}
        confirmLabel="Rename"
        error={dialogError}
        onSubmit={startRename}
        onClose={() => setDialog(null)}
      />
      <Dialog title="Update links?" open={dialog === 'rename-confirm'} onClose={() => setDialog(null)}>
        {renamePlan && (
          <>
            <p>
              {linkCount} link(s) point to “{noteTitle(renamePlan.from)}”
              {otherNotes.length ? ` in ${otherNotes.length} other note(s)` : ''}. Update them to “{noteTitle(renamePlan.to)}”?
            </p>
            {otherNotes.length > 0 && (
              <ul className="link-list small">
                {otherNotes.slice(0, 8).map((a) => (
                  <li key={a.path}>{a.path}</li>
                ))}
                {otherNotes.length > 8 && <li>…and {otherNotes.length - 8} more</li>}
              </ul>
            )}
            {dialogError && <p role="alert" className="error-text">{dialogError}</p>}
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button type="button" className="btn" onClick={() => finishRename(renamePlan, false)}>
                Rename only
              </button>
              <button type="button" className="btn primary" onClick={() => finishRename(renamePlan, true)}>
                Rename and update links
              </button>
            </div>
          </>
        )}
      </Dialog>
      <ConfirmDialog
        title="Create note?"
        message={`There is no note called “${linkTarget}” yet. Create it?`}
        open={dialog === 'create-link'}
        confirmLabel="Create note"
        onConfirm={() => void createNoteAt(linkTarget)}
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
      <QuickSwitcher
        open={dialog === 'switcher'}
        paths={index.paths}
        recents={recents}
        onOpen={(p) => {
          setDialog(null);
          void openNote(p);
        }}
        onCreate={(name) => {
          setDialogError(null);
          void createNoteAt(name).then((ok) => {
            if (!ok) setDialog('new');
          });
        }}
        onClose={() => setDialog(null)}
      />
      <SettingsPanel open={dialog === 'settings'} onClose={() => setDialog(null)} onRebuildIndex={rebuildIndex} />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
