import { NoteHistory } from './ui/NoteHistory';
import { useAppUpdate } from './app/useAppUpdate';
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyReply, BeforeCopyError, saveAsNew, undoApply } from './ai/apply';
import { handoffTarget } from './ai/target';
import { ReplyDialog } from './ui/ReplyDialog';
import { AskClaudePanel } from './ui/AskClaudePanel';
import { matchShortcut, shortcutLabel, type Command } from './app/shortcuts';
import { useMediaQuery } from './app/useMediaQuery';
import { useVault } from './app/useVault';
import { emptyCanvas, serializeCanvas } from './canvas/model';
import { stripMd } from './notes/links';
import { NoteIndex } from './notes/noteIndex';
import { applyFolderRename, applyRename, planFolderRename, planRename, type FolderRenamePlan, type RenamePlan } from './notes/rename';
import { normalizePath } from './storage/paths';
import { ATTACHMENTS_DIR, imageMarkdown, imageType, resolveImageRef } from './notes/attachments';
import { FileExistsError } from './storage/types';
import { ConfirmDialog, Dialog, PromptDialog } from './ui/Dialog';
import { FileTree } from './ui/FileTree';
import { Icon, type IconName } from './ui/Icon';
import { requestPersistence } from './platform';
import { useSync } from './app/useSync';
import { dismissInstallHint, installHintDismissed, isAppleTouchBrowser, runningInFrame, storageFixKind } from './app/installHelp';
import { InstallGuideDialog, StorageFixDialog } from './ui/InstallHelp';
import { Inspector } from './ui/Inspector';
import { NotePane, type ViewMode } from './ui/NotePane';
import { BIG_NOTE_CHARS, prefetchBigEditor } from './ui/Editor';
import { QuickSwitcher } from './ui/QuickSwitcher';
import { SearchPanel } from './ui/SearchPanel';
import { SettingsPanel } from './ui/SettingsPanel';
import { AIIntegrations } from './ui/AIIntegrations';
import { TagsPanel } from './ui/TagsPanel';
import { CanvasPanel, canvasName } from './ui/canvas/CanvasPanel';
import { CanvasView } from './ui/canvas/CanvasView';
import { GraphView } from './ui/graph/GraphView';
import { PromoteDialog } from './ui/graph/PromoteDialog';
import { addRelation } from './graph/promote';
import { ExportVerificationError, buildExport } from './backup/export';
import { ShareNeedsTapError, deliverFile } from './backup/deliver';
import { applyImport, planImport, type ImportPlan } from './backup/import';
import { LIMITS } from './backup/zip';
import { dismissReminder, readBackupState, recordChange, recordExport, reminderDays } from './backup/reminder';
import { ImportDialog } from './ui/ImportDialog';
import { SidebarFooter } from './ui/SidebarFooter';
import { TrashDialog } from './ui/TrashDialog';
import { plural } from './ui/format';
import { useStorageMonitor } from './app/useStorageMonitor';
import { isQuotaError } from './storage/quota';
import { noteTitle, toNotePath } from './vault/tree';
import { CANVAS_DIR, CANVAS_EXT, type NoteSnapshot, type Vault } from './vault/vault';

const PREFS_KEY = 'atlas.ui.v1';
interface Prefs {
  sidebar: boolean;
  sidebarWidth: number;
  denseTree: boolean;
  inspector: boolean;
  mode: ViewMode;
}
function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return { sidebar: p.sidebar !== false, sidebarWidth: typeof p.sidebarWidth==='number'&&Number.isFinite(p.sidebarWidth)?Math.min(480,Math.max(230,p.sidebarWidth)):304, denseTree:p.denseTree===true, inspector: p.inspector === true, mode: p.mode === 'preview' ? 'preview' : 'edit' };
  } catch {
    return { sidebar: true, sidebarWidth:304, denseTree:false, inspector: false, mode: 'edit' };
  }
}

type DialogName = 'history' | 'new' | 'trash' | 'settings' | 'ai-integrations' | 'rename' | 'rename-confirm' | 'create-link' | 'switcher' | 'new-canvas' | 'trash-canvas' | 'promote' | 'import' | 'trash-browser' | 'ask-claude' | 'reply' | 'install' | 'storage-fix' | 'folder-actions' | 'new-folder' | 'rename-folder' | 'rename-folder-confirm' | 'trash-folder' | null;
type SidebarTab = 'files' | 'search' | 'tags' | 'canvas' | 'graph';
const SIDEBAR_TABS: { id: SidebarTab; label: string; icon: IconName }[] = [
  { id: 'files', label: 'Files', icon: 'files' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'tags', label: 'Tags', icon: 'tag' },
  { id: 'canvas', label: 'Canvas', icon: 'canvas' },
  { id: 'graph', label: 'Graph', icon: 'graph' },
];

/** Asked once per session, when a note is first created. */
let askedPersistence = false;

/** "Untitled", then "Untitled 2", … — the first name not yet used at the top of the vault. */
function untitledName(paths: string[]): string {
  const taken = new Set(paths.map((p) => p.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'Untitled' : `Untitled ${n}`;
    if (!taken.has(`${name.toLowerCase()}.md`)) return name;
  }
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const { state, reload } = useVault();
  const update = useAppUpdate();
  const compact = useMediaQuery('(max-width: 700px)');
  const [installHidden, setInstallHidden] = useState(() => installHintDismissed());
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
  const [mainView, setMainView] = useState<'note' | 'canvas' | 'graph'>('note');
  const [graphOpen, setGraphOpen] = useState({ id: 0, local: false });
  const [promote, setPromote] = useState<{ from: string; to: string; snapshot: NoteSnapshot; linkText: string } | null>(null);
  const [canvas, setCanvas] = useState<NoteSnapshot | null>(null);
  const [canvasOpenId, setCanvasOpenId] = useState(0);
  const [canvases, setCanvases] = useState<string[]>([]);
  const [canvasNote, setCanvasNote] = useState<string | null>(null);
  const [renamePlan, setRenamePlan] = useState<RenamePlan | null>(null);
  /** The folder whose actions are open, and where New note / New folder put things ('' = top level). */
  const [folder, setFolder] = useState<string | null>(null);
  const [newIn, setNewIn] = useState('');
  const [folderPlan, setFolderPlan] = useState<FolderRenamePlan | null>(null);
  const [linkTarget, setLinkTarget] = useState('');
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const [backupTick, setBackupTick] = useState(0);
  const [backupBusy, setBackupBusy] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ fileName: string; plan: ImportPlan; progress: { done: number; total: number } | null } | null>(null);
  const [trashCount, setTrashCount] = useState(0);
  const [saveFailure, setSaveFailure] = useState<{ path: string; message: string; content: string } | null>(null);
  const saveFailureRef = useRef(saveFailure);
  saveFailureRef.current = saveFailure;
  const storageMon = useStorageMonitor();

  const vault = state.status === 'ready' ? state.vault : null;

  useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* optional preferences */ } }, [prefs]);
  useEffect(() => {
    if (!compact) setOverlay(null);
  }, [compact]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  /** Bumped by every explicit rebuild, so a slower background build from launch never replaces a newer index. */
  const indexGen = useRef(0);
  const rebuildIndex = useCallback(async () => {
    if (!vault) return 0;
    indexGen.current++;
    const built = await NoteIndex.build(vault);
    setIndex(built);
    setIndexVersion((v) => v + 1);
    void vault.writeIndexCache(built.toCache()).catch(() => null);
    return built.paths.length;
  }, [vault]);

  // Search entries of edited notes are refreshed once typing pauses (NoteIndex.update); re-render when that happens.
  useEffect(() => {
    if (!index) return;
    index.onSearchUpdated = () => setIndexVersion((v) => v + 1);
    return () => {
      index.onSearchUpdated = null;
    };
  }, [index]);

  // Opening: show the cached index at once (a 5000-note vault otherwise waits ~5 s for every file to be read),
  // then build a fresh one from the files in the background and swap it in. Edits made in between are replayed.
  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    const gen = indexGen.current;
    void (async () => {
      const cached = NoteIndex.fromCache(await vault.readIndexCache());
      if (cancelled) return;
      if (cached) {
        cached.startJournal();
        performance.mark('atlas:index-cached'); // read by tests/perf/large-vault.mjs
        setIndex(cached);
        setIndexVersion((v) => v + 1);
      }
      const fresh = await NoteIndex.build(vault);
      if (cancelled || gen !== indexGen.current) return;
      if (cached) {
        for (let pending = cached.takeJournal(); pending.length > 0; pending = cached.takeJournal()) {
          await fresh.refresh(vault, pending);
          if (cancelled || gen !== indexGen.current) return;
        }
      }
      performance.mark('atlas:index-fresh');
      // A vault with huge notes gets the editor for them ahead of time (and so has it offline).
      if (fresh.paths.some((p) => (fresh.get(p)?.content.length ?? 0) >= BIG_NOTE_CHARS)) prefetchBigEditor();
      setIndex(fresh);
      setIndexVersion((v) => v + 1);
      void vault.writeIndexCache(fresh.toCache()).catch(() => null);
    })().catch((e) => console.warn('Index: could not open', e));
    return () => {
      cancelled = true;
    };
  }, [vault]);

  const refreshTrash = useCallback(async () => {
    if (!vault) return;
    try {
      setTrashCount((await vault.listTrash()).length);
    } catch (e) {
      console.warn('Could not read the Trash', e);
    }
  }, [vault]);
  useEffect(() => {
    void refreshTrash();
  }, [refreshTrash]);

  /** Saves the open editor. If the save fails (e.g. storage full) the caller must not leave it: its text would be lost. */
  const ensureSaved = useCallback(async () => {
    const ok = (await flushRef.current?.()) ?? true;
    if (!ok) setToast("This note hasn't saved yet — empty the Trash to free space, then try again.");
    return ok;
  }, []);

  const refreshCanvases = useCallback(async () => {
    if (vault) setCanvases((await vault.listCanvases()).sort());
  }, [vault]);
  useEffect(() => {
    void refreshCanvases();
  }, [refreshCanvases]);

  // GitHub sync (Settings → Sync with GitHub): flush typing first; afterwards refresh what changed on this device.
  const noteRef = useRef(note);
  noteRef.current = note;
  // ── Images ──────────────────────────────────────────────────────
  /** Object URLs of images shown so far, by vault path (released when an image changes or the vault reloads). */
  const imageUrls = useRef(new Map<string, string>());
  /** The vault's images, for ![[name.png]] embeds; read once and again after anything changes. */
  const imageList = useRef<Promise<string[]> | null>(null);
  const forgetImages = (paths?: string[]) => {
    imageList.current = null;
    for (const [p, url] of imageUrls.current) {
      if (paths && !paths.includes(p)) continue;
      URL.revokeObjectURL(url);
      imageUrls.current.delete(p);
    }
  };
  const loadImage = useCallback(
    async (ref: string, embed: boolean, notePath: string): Promise<string | null> => {
      if (!vault) return null;
      let byName: ((name: string) => string | null) | undefined;
      if (embed) {
        imageList.current ??= vault.listImages();
        const all = await imageList.current;
        byName = (name) => {
          const n = name.toLowerCase();
          const hits = all.filter((p) => p.toLowerCase() === n || p.toLowerCase().endsWith(`/${n}`));
          return hits.find((p) => p.startsWith(`${ATTACHMENTS_DIR}/`)) ?? hits[0] ?? null;
        };
      }
      const path = resolveImageRef(ref, notePath, byName);
      if (!path) return null;
      const cached = imageUrls.current.get(path);
      if (cached) return cached;
      try {
        const bytes = await vault.readImage(path);
        const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: imageType(path) }));
        imageUrls.current.set(path, url);
        return url;
      } catch {
        return null;
      }
    },
    [vault],
  );
  useEffect(() => () => forgetImages(), [vault]);
  const addImages = useCallback(
    async (files: File[]): Promise<string[]> => {
      if (!vault) return [];
      const out: string[] = [];
      for (const f of files) {
        try {
          const path = await vault.addImage(f.name, f.type, new Uint8Array(await f.arrayBuffer()));
          out.push(imageMarkdown(path));
        } catch (e) {
          setToast(`Could not add “${f.name || 'image'}”: ${errMsg(e)}`);
        }
      }
      if (out.length) {
        imageList.current = null;
        setToast(out.length === 1 ? 'Image added' : `${out.length} images added`);
      }
      return out;
    },
    [vault],
  );

  const sync = useSync(vault, ensureSaved, async (paths) => {
    forgetImages(paths);
    await reload();
    await refreshCanvases();
    await rebuildIndex();
    const open = noteRef.current;
    if (vault && open && paths.includes(open.path)) {
      if (!(await ensureSaved())) return;
      try {
        setNote(await vault.read(open.path));
        setOpenId((n) => n + 1);
      } catch {
        setNote(null); // moved to the Trash because it was deleted in the repository
      }
    }
  });

  const openCanvas = useCallback(
    async (path: string) => {
      if (!vault) return;
      if (!(await ensureSaved())) return;
      if (compact) setOverlay(null);
      try {
        setCanvas(await vault.readCanvas(path));
        setCanvasOpenId((n) => n + 1);
        setCanvasNote(null);
        setMainView('canvas');
      } catch (e) {
        setToast(`Could not open canvas: ${errMsg(e)}`);
      }
    },
    [vault, compact, ensureSaved],
  );

  const openGraph = useCallback(
    async (local: boolean) => {
      if (!(await ensureSaved())) return;
      if (compact) setOverlay(null);
      setCanvasNote(null);
      setGraphOpen((g) => ({ id: g.id + 1, local }));
      setMainView('graph');
    },
    [compact, ensureSaved],
  );

  const bumpIndex = () => setIndexVersion((v) => v + 1);

  const openNote = useCallback(
    async (path: string) => {
      if (!vault) return;
      if (!(await ensureSaved())) return;
      setSelected(path);
      setUndo(null);
      setNoteError(null);
      if (compact) setOverlay(null);
      try {
        setNote(await vault.read(path));
        setMainView('note');
        setOpenId((n) => n + 1);
        setRecents((r) => [path, ...r.filter((p) => p !== path)].slice(0, 20));
      } catch (e) {
        setNote(null);
        setNoteError(errMsg(e));
      }
    },
    [vault, compact, ensureSaved],
  );

  const toggle = useCallback(
    (pane: 'sidebar' | 'inspector') => {
      if (compact) setOverlay((o) => (o === pane ? null : pane));
      else setPrefs((p) => ({ ...p, [pane]: !p[pane] }));
    },
    [compact],
  );

  const setMode = useCallback(async (mode: ViewMode) => {
    if (!(await ensureSaved())) return;
    setPrefs((p) => ({ ...p, mode }));
  }, [ensureSaved]);

  const showSidebarTab = useCallback(
    (tab: SidebarTab) => {
      setSidebarTab(tab);
      if (compact) setOverlay('sidebar');
      else setPrefs((p) => ({ ...p, sidebar: true }));
    },
    [compact],
  );

  const [askInitial, setAskInitial] = useState<string[]>([]);
  /** Opens Ask AI with only the open note selected (none when no note is showing). Saves the note first. */
  const openAsk = useCallback(async () => {
    if (!(await ensureSaved())) return;
    setAskInitial(mainView === 'note' && note ? [note.path] : []);
    setDialog('ask-claude');
  }, [ensureSaved, mainView, note]);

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
      } else if (cmd === 'ask-claude') void openAsk();
    },
    [toggle, setMode, prefs.mode, showSidebarTab, openAsk],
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

  const createNoteAt = async (input: string, open = true): Promise<string | null> => {
    if (!vault) return null;
    try {
      const path = toNotePath(input);
      const content = `# ${noteTitle(path)}\n`;
      const created = await vault.create(path, content);
      // The first note is real data now: ask the browser to keep it (Safari grants this quietly, or not at all).
      if (!askedPersistence) {
        askedPersistence = true;
        void requestPersistence().catch(() => null);
      }
      index?.update(created.path, content, created.hash);
      bumpIndex();
      setDialog(null);
      setNewIn('');
      await reload();
      if (open) await openNote(created.path);
      return created.path;
    } catch (e) {
      const msg = e instanceof FileExistsError ? 'A note with that name already exists.' : errMsg(e);
      setDialogError(msg);
      if (!open) setToast(msg);
      return null;
    }
  };

  const trashNote = async () => {
    if (!vault || !note) return;
    try {
      if (!(await ensureSaved())) return;
      await vault.trash(note.path);
      index?.remove(note.path);
      bumpIndex();
      setRecents((r) => r.filter((p) => p !== note.path));
      setToast(`Moved “${noteTitle(note.path)}” to Trash`);
      void refreshTrash();
      setNote(null);
      setSelected(null);
      await reload();
    } catch (e) {
      setToast(`Could not move to Trash: ${errMsg(e)}`);
    }
    setDialog(null);
  };

  const startRename = async (value: string) => {
    if (!note) return;
    await renameNotePath(note.path, normalizePath(toNotePath(value)));
  };

  /** Renames or moves any note (the open one or, after drag and drop, another). Asks first when links point to it. */
  const renameNotePath = async (from: string, to: string) => {
    if (!vault || !index) return;
    try {
      if (to === from) return setDialog(null);
      if (await vault.storage.exists(to)) {
        setDialogError('A note with that name already exists.');
        if (dialog !== 'rename') setToast(`Could not move: “${to}” already exists.`);
        return;
      }
      if (!(await ensureSaved())) return;
      const plan = planRename(index, from, to);
      setRenamePlan(plan);
      setDialogError(null);
      if (plan.affected.length) setDialog('rename-confirm');
      else await finishRename(plan, false);
    } catch (e) {
      setDialogError(errMsg(e));
    }
  };

  /** Drag and drop in the file tree: moves a note or a folder into another folder, keeping its name. */
  const moveByDrag = async (from: string, kind: 'note' | 'folder', toFolder: string) => {
    const name = from.slice(from.lastIndexOf('/') + 1);
    const to = toFolder ? `${toFolder}/${name}` : name;
    if (kind === 'note') return renameNotePath(from, to);
    setFolder(from);
    await moveFolderPath(from, to);
  };

  const finishRename = async (plan: RenamePlan, updateLinks: boolean) => {
    if (!vault || !index) return;
    try {
      const res = await applyRename(vault, index, plan, updateLinks);
      setDialog(null);
      await reload();
      await rebuildIndex();
      setRecents((r) => r.map((p) => (p === plan.from ? plan.to : p)));
      // The moved note opens if it was the open one; otherwise the open note reloads (its links may have changed).
      const moved = plan.from.slice(0, plan.from.lastIndexOf('/') + 1) !== plan.to.slice(0, plan.to.lastIndexOf('/') + 1) && noteTitle(plan.from) === noteTitle(plan.to);
      if (!note || note.path === plan.from) await openNote(plan.to);
      else await openNote(note.path);
      const where = plan.to.includes('/') ? plan.to.slice(0, plan.to.lastIndexOf('/')) : 'the top of the vault';
      const parts = [moved ? `Moved “${noteTitle(plan.to)}” to ${where}` : `Renamed to “${noteTitle(plan.to)}”`];
      if (updateLinks) parts.push(`${res.updated.length} note(s) updated`);
      if (res.canvases.length) parts.push(`${res.canvases.length} canvas(es) updated`);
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

  // ── Folder operations ────────────────────────────────────────────

  const folderName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

  const openFolderActions = (path: string) => {
    setFolder(path);
    setDialogError(null);
    setDialog('folder-actions');
  };

  const newNoteIn = (dir: string) => {
    setNewIn(dir);
    setDialogError(null);
    setDialog('new');
  };

  const newFolderIn = (dir: string) => {
    setNewIn(dir);
    setDialogError(null);
    setDialog('new-folder');
  };

  const createFolder = async (input: string) => {
    if (!vault) return;
    try {
      const path = await vault.createFolder(normalizePath(input.trim().replace(/\/+$/, '')));
      setDialog(null);
      await reload();
      setToast(`Created folder “${folderName(path)}”`);
    } catch (e) {
      setDialogError(e instanceof FileExistsError ? 'A folder or note with that name already exists.' : errMsg(e));
    }
  };

  const startFolderRename = async (value: string) => {
    if (folder === null) return;
    await moveFolderPath(folder, normalizePath(value.trim().replace(/\/+$/, '')));
  };

  const moveFolderPath = async (from: string, to: string) => {
    if (!vault || !index) return;
    const fail = (msg: string) => {
      setDialogError(msg);
      if (dialog !== 'rename-folder') setToast(`Could not move: ${msg}`);
    };
    try {
      if (to === from) return setDialog(null);
      if (to.startsWith(`${from}/`)) return fail('A folder cannot be moved into itself.');
      if ((await vault.folderExists(to)) || (await vault.storage.exists(to))) return fail('A folder or note with that name already exists.');
      if (!(await ensureSaved())) return;
      const plan = planFolderRename(index, from, to);
      setFolderPlan(plan);
      setDialogError(null);
      if (plan.affected.some((a) => !a.path.startsWith(`${from}/`))) setDialog('rename-folder-confirm');
      else await finishFolderRename(plan, true);
    } catch (e) {
      setDialogError(errMsg(e));
    }
  };

  const finishFolderRename = async (plan: FolderRenamePlan, updateLinks: boolean) => {
    if (!vault || !index) return;
    try {
      const res = await applyFolderRename(vault, index, plan, updateLinks);
      forgetImages();
      setDialog(null);
      const moved = new Map(plan.moves.map((m) => [m.from, m.to]));
      setRecents((r) => r.map((p) => moved.get(p) ?? p));
      await reload();
      await rebuildIndex();
      if (note && moved.has(note.path)) await openNote(moved.get(note.path)!);
      const parts = [`Moved folder to “${plan.to}”`];
      if (updateLinks && res.updated.length) parts.push(`${res.updated.length} note(s) updated`);
      if (res.canvases.length) parts.push(`${res.canvases.length} canvas(es) updated`);
      setToast(parts.join(' · '));
      if (res.conflicts.length || res.failed.length) {
        setBanner(
          [
            ...res.conflicts.map((c) => `“${c.path}” changed during the move; its link update was saved as “${c.conflictPath}”.`),
            ...res.failed.map((f) => `Could not update links in “${f.path}”: ${f.error}`),
          ].join(' '),
        );
      }
    } catch (e) {
      setDialogError(errMsg(e));
      setDialog('rename-folder');
    }
  };

  const trashFolder = async () => {
    if (!vault || folder === null) return;
    try {
      if (!(await ensureSaved())) return;
      const trashed = await vault.trashFolder(folder);
      forgetImages();
      for (const p of trashed) index?.remove(p);
      bumpIndex();
      const gone = new Set(trashed);
      setRecents((r) => r.filter((p) => !gone.has(p)));
      if (note && gone.has(note.path)) {
        setNote(null);
        setSelected(null);
      }
      setToast(`Moved folder “${folderName(folder)}” to Trash${trashed.length ? ` (${trashed.length} file${trashed.length === 1 ? '' : 's'})` : ''}`);
      void refreshTrash();
      await reload();
    } catch (e) {
      setToast(`Could not move to Trash: ${errMsg(e)}`);
    }
    setDialog(null);
  };

  const createCanvas = async (input: string) => {
    if (!vault) return;
    const name = input.trim().replace(/\.canvas$/i, '');
    if (name.includes('/')) return setDialogError('Canvas names cannot contain “/”.');
    try {
      const created = await vault.createCanvas(`${CANVAS_DIR}/${name}${CANVAS_EXT}`, serializeCanvas(emptyCanvas()));
      setDialog(null);
      await refreshCanvases();
      await openCanvas(created.path);
    } catch (e) {
      setDialogError(e instanceof FileExistsError ? 'A canvas with that name already exists.' : errMsg(e));
    }
  };

  const trashCanvas = async () => {
    if (!vault || !canvas) return;
    try {
      if (!(await ensureSaved())) return;
      await vault.trashCanvas(canvas.path);
      setToast(`Moved canvas “${canvasName(canvas.path)}” to Trash`);
      void refreshTrash();
      setCanvas(null);
      setMainView('note');
      await refreshCanvases();
    } catch (e) {
      setToast(`Could not move to Trash: ${errMsg(e)}`);
    }
    setDialog(null);
  };

  const startPromote = async (from: string, to: string) => {
    if (!vault || !index) return;
    try {
      if (!(await ensureSaved())) return;
      const snapshot = await vault.read(from); // the preview and the save both use this exact version
      setPromote({ from, to, snapshot, linkText: index.resolver.linkTextFor(to) });
      setDialog('promote');
    } catch (e) {
      setToast(`Could not read “${noteTitle(from)}”: ${errMsg(e)}`);
    }
  };

  const finishPromote = async (name: string) => {
    setDialog(null);
    if (!vault || !index || !promote) return;
    const { from, snapshot, linkText } = promote;
    const r = addRelation(snapshot.content, name, linkText);
    if (!r.ok) return setToast(r.reason);
    try {
      const res = await vault.save(from, r.content, snapshot.hash);
      if (res.status === 'conflict') {
        setBanner(
          `“${noteTitle(from)}” was changed somewhere else before the relationship was added. The original was kept, and the version with the relationship was saved as “${noteTitle(res.conflictPath)}”.`,
        );
        await reload();
        await rebuildIndex();
        return;
      }
      index.update(from, r.content, res.hash);
      bumpIndex();
      setNote((n) => (n && n.path === from ? { path: from, content: r.content, hash: res.hash } : n));
      setOpenId((n) => n + 1);
      setToast(`Added “${name}” relationship to ${noteTitle(from)}`);
    } catch (e) {
      setToast(`Could not add the relationship: ${errMsg(e)}`);
    }
  };

  const onCanvasConflict = useCallback(
    async (path: string, conflictPath: string) => {
      setBanner(
        `Canvas “${canvasName(path)}” was changed somewhere else. The original was kept, and your layout was saved as “${canvasName(conflictPath)}”, which is now open.`,
      );
      await refreshCanvases();
      await openCanvas(conflictPath);
    },
    [refreshCanvases, openCanvas],
  );

  const onSaved = useCallback(
    (path: string, content: string, hash: string) => {
      recordChange(Date.now());
      setSaveFailure((f) => (f && f.path === path ? null : f));
      index?.update(path, content, hash);
      bumpIndex();
      setNote((n) => (n && n.path === path ? { path, content, hash } : n));
    },
    [index],
  );

  // ── Ask AI: bringing a reply back ──────────────────────────
  const [reply, setReply] = useState<{ base: NoteSnapshot; notice: string | null; error: string | null; busy: boolean } | null>(null);
  const [undo, setUndo] = useState<{ path: string; before: string; hash: string } | null>(null);
  // Undo stays until dismissed, the note is edited, or another note is opened (no timer: WCAG 2.2.1).
  const [awaitingReply, setAwaitingReply] = useState<string | null>(null);

  const openReply = async () => {
    if (!vault || !note) return;
    if (!(await ensureSaved())) return;
    try {
      setReply({ base: await vault.read(note.path), notice: null, error: null, busy: false });
      setDialog('reply');
    } catch (e) {
      setToast(`Could not read “${noteTitle(note.path)}”: ${errMsg(e)}`);
    }
  };

  /** Shows new text in the open editor after it was written outside the editor. */
  const showWritten = (path: string, content: string, hash: string) => {
    onSaved(path, content, hash);
    setOpenId((n) => n + 1);
  };

  const applyFromReply = async (content: string) => {
    if (!vault || !reply || reply.busy) return;
    const { base } = reply;
    setReply({ ...reply, busy: true, error: null });
    try {
      const r = await applyReply(vault, base.path, content, base.hash);
      if (r.status === 'stale') {
        setReply({ base: r.current, notice: "This note changed — here's the updated comparison", error: null, busy: false });
        return;
      }
      setDialog(null);
      setReply(null);
      if (r.status === 'unchanged') return setToast('No changes to apply');
      if (r.status === 'conflict') {
        setBanner(
          `“${noteTitle(base.path)}” was changed somewhere else while applying the AI's version. The original was kept, and the AI's version was saved as “${noteTitle(r.conflictPath)}”.`,
        );
        await reload();
        await rebuildIndex();
        return;
      }
      showWritten(base.path, content, r.hash);
      setAwaitingReply((a) => (a === base.path ? null : a));
      await refreshTrash();
      setToast(null);
      setUndo({ path: base.path, before: r.before, hash: r.hash });
    } catch (e) {
      await refreshTrash();
      setReply({
        base,
        notice: null,
        error:
          e instanceof BeforeCopyError
            ? "Couldn't keep a copy of the current note, so nothing was changed. Empty the Trash to free space, then try again."
            : `Couldn't save the AI's version: ${errMsg(e)}. The previous version is in the Trash.`,
        busy: false,
      });
    }
  };

  const undoFromReply = async () => {
    if (!vault || !undo) return;
    const u = undo;
    setUndo(null);
    if (!(await ensureSaved())) return;
    try {
      const r = await undoApply(vault, u.path, u.before, u.hash);
      if (r.status === 'changed') return setToast('This note changed after applying — the previous version is still in the Trash');
      if (note?.path === u.path) showWritten(u.path, u.before, r.hash);
      else onSaved(u.path, u.before, r.hash);
      setToast('Undone');
    } catch (e) {
      setToast(`Could not undo: ${errMsg(e)} — the previous version is still in the Trash`);
    }
  };

  const saveReplyAsNew = async (content: string) => {
    if (!vault || !reply || reply.busy) return;
    setReply({ ...reply, busy: true, error: null });
    try {
      const path = await saveAsNew(vault, reply.base.path, content);
      setAwaitingReply((a) => (a === reply.base.path ? null : a));
      recordChange(Date.now());
      setDialog(null);
      setReply(null);
      await reload();
      await rebuildIndex();
      setToast(`Saved as “${noteTitle(path)}”`);
    } catch (e) {
      setReply({ ...reply, busy: false, error: `Could not save the new note: ${errMsg(e)}` });
    }
  };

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

  const onSaveError = useCallback((path: string, e: unknown, content: string) => {
    setSaveFailure({
      path,
      content,
      message: isQuotaError(e)
        ? "Couldn't save — storage is full. Your text is still here. Empty the Trash to free space, and it will save again."
        : `Couldn't save “${noteTitle(path)}”: ${errMsg(e)}. Your text is still here.`,
    });
  }, []);

  // ── Backup: export / import ──────────────────────────────────────

  type ReadyExport = { bytes: Uint8Array; fileName: string; files: number; note: string };
  const [pendingExport, setPendingExport] = useState<ReadyExport | null>(null);
  const deliverExport = useCallback(async (x: ReadyExport) => {
    const outcome = await deliverFile(x.bytes, x.fileName);
    if (outcome !== 'cancelled') {
      recordExport({ at: Date.now(), files: x.files, bytes: x.bytes.length });
      setBackupTick((n) => n + 1);
      setToast(`Exported ${plural(x.files, 'file')}${x.note}`);
    }
  }, []);
  const savePendingExport = async () => {
    if (!pendingExport) return;
    try {
      await deliverExport(pendingExport);
      setPendingExport(null);
    } catch (e) {
      if (!(e instanceof ShareNeedsTapError)) {
        setPendingExport(null);
        setBanner(`Export failed: ${errMsg(e)}`);
      }
    }
  };

  const runExport = async (vault: Vault) => {
    const saved = (await flushRef.current?.()) ?? true;
    // Text that could not be saved goes into the export as its own file, so the backup never misses it.
    const failure = saved ? null : saveFailureRef.current;
    const unsavedPath = failure ? failure.path.replace(/(\.[^./]+)$/, ' (unsaved)$1') : null;
    setBackupBusy('Preparing export…');
    setPendingExport(null);
    try {
      const { bytes, fileName, manifest } = await buildExport(vault, new Date(), __APP_VERSION__, failure && unsavedPath ? { [unsavedPath]: failure.content } : {});
      const ready = { bytes, fileName, files: manifest.files.length, note: unsavedPath ? `, including the unsaved text as ${unsavedPath}` : '' };
      try {
        await deliverExport(ready);
      } catch (e) {
        // Building the zip took long enough that Safari no longer counts the tap: keep the verified zip for a fresh tap.
        if (e instanceof ShareNeedsTapError) setPendingExport(ready);
        else throw e;
      }
    } catch (e) {
      setBanner(
        e instanceof ExportVerificationError
          ? `Export failed: ${e.path} did not match after zipping. No file was saved.`
          : `Export failed: ${errMsg(e)}`,
      );
    } finally {
      setBackupBusy(null);
    }
  };

  const exportRunning = useRef(false);
  const exportVault = useCallback(async () => {
    if (!vault || exportRunning.current) return; // a second tap must not start a second export
    exportRunning.current = true;
    try {
      await runExport(vault);
    } finally {
      exportRunning.current = false;
    }
  }, [vault, runExport]);


  const startImport = useCallback(
    async (file: File) => {
      if (!vault) return;
      await flushRef.current?.();
      setBackupBusy(`Reading ${file.name}…`);
      try {
        if (file.size > LIMITS.zipBytes) throw new Error('This zip is larger than 200 MB, which is more than ATLAS can import at once.');
        const plan = await planImport(vault, new Uint8Array(await file.arrayBuffer()), new Date());
        setImporting({ fileName: file.name, plan, progress: null });
        setDialog('import');
      } catch (e) {
        setDialog(null);
        setBanner(`Couldn't import ${file.name}: ${errMsg(e)}`);
      } finally {
        setBackupBusy(null);
      }
    },
    [vault],
  );

  const importRunning = useRef(false);
  const finishImport = useCallback(async () => {
    if (!vault || !importing || importRunning.current) return; // a second tap must not import everything again
    importRunning.current = true;
    setImporting((i) => (i ? { ...i, progress: { done: 0, total: i.plan.entries.filter((e) => e.status !== 'identical').length } } : i));
    let r: Awaited<ReturnType<typeof applyImport>>;
    try {
      r = await applyImport(vault, importing.plan, (done, total) => setImporting((i) => (i ? { ...i, progress: { done, total } } : i)));
    } catch (e) {
      // Failed before its first write (applyImport reports failures after that in r.failed).
      setDialog(null);
      setImporting(null);
      setBanner(`Import failed: ${errMsg(e)}. Nothing was changed.`);
      return;
    } finally {
      importRunning.current = false;
    }
    setDialog(null);
    setImporting(null);
    await reload();
    await rebuildIndex();
    await refreshCanvases();
    void storageMon.check();
    if (r.written.length) recordChange(Date.now());
    if (r.failed) {
      setBanner(
        `Import stopped at “${r.failed.path}”: ${r.failed.error}. ${r.written.length} files were added before that; nothing existing was changed.`,
      );
    } else {
      setToast(`Imported ${r.written.length} files${r.copies.length ? ` (${r.copies.length} saved as copies)` : ''}`);
    }
  }, [vault, importing, reload, rebuildIndex, refreshCanvases, storageMon.check]);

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
  // Only where installing helps: a browser tab on an iPad or iPhone, with storage working.
  const showInstallHint = state.persistent && !installHidden && isAppleTouchBrowser();

  const canvasEntry = canvasNote ? index.get(canvasNote) : undefined;
  const inspectorNote: NoteSnapshot | null =
    mainView !== 'note' ? (canvasEntry ? { path: canvasEntry.path, content: canvasEntry.content, hash: canvasEntry.hash } : null) : note;
  const sidebarVisible = compact ? overlay === 'sidebar' : prefs.sidebar;
  const inspectorVisible = compact ? overlay === 'inspector' : prefs.inspector;
  const backupState = readBackupState();
  void backupTick; // re-read after export/dismiss
  const reminder = reminderDays(backupState, Date.now(), index.paths.length);
  const otherNotes = renamePlan ? renamePlan.affected.filter((a) => a.path !== renamePlan.from) : [];
  const linkCount = renamePlan ? renamePlan.affected.reduce((n, a) => n + a.links, 0) : 0;

  return (
    <div className={`app ${compact ? 'compact' : ''} ${prefs.denseTree ? 'dense-tree' : ''}`}>
      <header className="toolbar">
        <button type="button" className="icon-btn" onClick={() => toggle('sidebar')} aria-label="Toggle sidebar" aria-pressed={sidebarVisible} title={`Sidebar (${shortcutLabel('toggle-sidebar')})`}>
          <Icon name="sidebar" />
        </button>
        <div className="toolbar-title">
          {mainView === 'graph' ? (
            'Graph'
          ) : mainView === 'canvas' && canvas ? (
            <>
              <span className="crumb">Canvas</span>
              <span className="crumb-sep" aria-hidden="true">/</span>
              {canvasName(canvas.path)}
            </>
          ) : note ? (
            <>
              {note.path
                .split('/')
                .slice(0, -1)
                .map((f, i) => (
                  <span key={i}>
                    <span className="crumb">{f}</span>
                    <span className="crumb-sep" aria-hidden="true">/</span>
                  </span>
                ))}
              {noteTitle(note.path)}
            </>
          ) : (
            <span className="wordmark">Atlas</span>
          )}
        </div>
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
          <span>{state.warning}</span>
          <span className="banner-actions">
            <button type="button" className="btn small" onClick={() => setDialog('storage-fix')}>
              How to fix
            </button>
          </span>
        </div>
      )}
      {saveFailure && (
        <div className="banner urgent" role="alert" data-testid="save-failure-banner">
          <span>{saveFailure.message}</span>
          <span className="banner-actions">
            <button
              type="button"
              className="btn small"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(saveFailure.content)
                  .then(() => setToast('Copied the unsaved text'))
                  .catch(() => setToast('Could not copy the text'))
              }
            >
              Copy text
            </button>
            <button type="button" className="btn small" onClick={() => setDialog('trash-browser')}>
              Open Trash
            </button>
            <button type="button" className="btn small" onClick={() => void exportVault()}>
              Export
            </button>
          </span>
        </div>
      )}
      {pendingExport && (
        <div className="banner" role="status" data-testid="export-ready">
          <span>Your export is ready ({pendingExport.fileName}).</span>
          <button type="button" className="btn primary small" onClick={() => void savePendingExport()}>
            Save export
          </button>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setPendingExport(null)}>
            <Icon name="close" size={16} />
          </button>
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

      {update.waiting && <div className="update-notice" role="status"><span>{update.error || 'Atlas update ready'}</span><button type="button" className="btn small" disabled={update.applying} onClick={()=>void update.apply(ensureSaved)}>{update.applying?'Updating…':'Save & update'}</button></div>}
      <div className="panes" inert={update.applying}>
        {sidebarVisible && (
          <nav className="sidebar" aria-label="Vault" style={compact?undefined:{width:`min(${prefs.sidebarWidth}px, 48vw)`}}>
            <div
              className="rail"
              role="tablist"
              aria-label="Sidebar view"
              aria-orientation="vertical"
              onKeyDown={(e) => {
                // One Tab stop for the whole rail; ↑/↓ (and Home/End) move between views, as in a native tab bar.
                const i = SIDEBAR_TABS.findIndex((t) => t.id === sidebarTab);
                const to =
                  e.key === 'ArrowDown' ? (i + 1) % SIDEBAR_TABS.length
                  : e.key === 'ArrowUp' ? (i - 1 + SIDEBAR_TABS.length) % SIDEBAR_TABS.length
                  : e.key === 'Home' ? 0
                  : e.key === 'End' ? SIDEBAR_TABS.length - 1
                  : -1;
                if (to < 0) return;
                e.preventDefault();
                const next = SIDEBAR_TABS[to]!;
                setSidebarTab(next.id);
                const tab = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to];
                tab?.focus();
                // Panels such as Search focus their field when they appear; keep focus on the rail while arrowing.
                setTimeout(() => tab?.focus(), 0);
              }}
            >
              {SIDEBAR_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === t.id}
                  tabIndex={sidebarTab === t.id ? 0 : -1}
                  title={t.label}
                  className={sidebarTab === t.id ? 'rail-btn active' : 'rail-btn'}
                  onClick={() => {
                    setSidebarTab(t.id);
                    if (t.id === 'search') setSearchFocus((n) => n + 1);
                  }}
                >
                  <Icon name={t.icon} />
                  <span className="sr-only">{t.label}</span>
                </button>
              ))}
            </div>
            <div className="sidebar-panel">
              <div className="sidebar-scroll">
                <div className="pane-head">
                  <h2 className="pane-title">{SIDEBAR_TABS.find((t) => t.id === sidebarTab)?.label}</h2>
                  {sidebarTab === 'files' && (
                    <button type="button" className="icon-btn" onClick={() => newFolderIn('')} aria-label="New folder" title="New folder">
                      <Icon name="folder-plus" />
                    </button>
                  )}
                  {compact && (
                    <button type="button" className="icon-btn" onClick={() => setOverlay(null)} aria-label="Close sidebar">
                      <Icon name="close" />
                    </button>
                  )}
                </div>
                {sidebarTab === 'files' &&
                  (state.tree.length ? (
                    <div className="tree-wrap" data-drop-root>
                      <div className="tree-options"><button type="button" className="btn small" aria-pressed={prefs.denseTree} onClick={()=>setPrefs(p=>({...p,denseTree:!p.denseTree}))}>{prefs.denseTree?'Comfortable':'Compact'}</button></div>
                      <FileTree nodes={state.tree} selected={selected} onSelect={openNote} onFolderActions={openFolderActions} onMove={moveByDrag} />
                    </div>
                  ) : (
                    <p className="muted pad">No notes yet.</p>
                  ))}
                {sidebarTab === 'search' && (
                  <SearchPanel index={index} indexVersion={indexVersion} query={searchQuery} focusToken={searchFocus} onQuery={setSearchQuery} onOpen={openNote} />
                )}
                {sidebarTab === 'canvas' && (
                  <CanvasPanel
                    canvases={canvases}
                    active={mainView === 'canvas' ? (canvas?.path ?? null) : null}
                    onOpen={openCanvas}
                    onNew={() => {
                      setDialogError(null);
                      setDialog('new-canvas');
                    }}
                  />
                )}
                {sidebarTab === 'graph' && (
                  <div className="panel">
                    <button type="button" className="btn wide" onClick={() => void openGraph(false)}>
                      Open graph
                    </button>
                    <button type="button" className="btn wide" disabled={!note} onClick={() => void openGraph(true)}>
                      {note ? `Local graph of “${noteTitle(note.path)}”` : 'Local graph (open a note first)'}
                    </button>
                    <p className="muted small pad-x">The graph shows links, embeds, tags and relationships from your notes. It never changes them.</p>
                  </div>
                )}
                {sidebarTab === 'tags' && <TagsPanel index={index} indexVersion={indexVersion} selected={selectedTag} onSelect={setSelectedTag} onOpen={openNote} />}
              </div>
              <SidebarFooter
                key={backupTick}
                trashCount={trashCount}
                reminder={reminder}
                storage={storageMon.level}
                storagePct={storageMon.pct}
                exportBusy={backupBusy !== null}
                onExport={() => void exportVault()}
                onDismissReminder={() => {
                  dismissReminder(Date.now());
                  setBackupTick((n) => n + 1);
                }}
                onOpenTrash={() => setDialog('trash-browser')}
                showInstall={showInstallHint}
                onInstall={() => setDialog('install')}
                sync={sync.status}
                onOpenSync={() => setDialog('settings')}
                onOpenAIIntegrations={() => setDialog('ai-integrations')}
              />
            </div>
          </nav>
        )}
        {sidebarVisible && !compact && <div className="sidebar-resize" role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-valuemin={230} aria-valuemax={480} aria-valuenow={prefs.sidebarWidth} tabIndex={0}
          onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);}}
          onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))setPrefs(p=>({...p,sidebarWidth:Math.max(230,Math.min(480,Math.round(e.clientX)))}));}}
          onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setPrefs(p=>({...p,sidebarWidth:Math.max(230,Math.min(480,p.sidebarWidth+(e.key==='ArrowRight'?16:-16)))}));}}}/>}
        <main className={mainView !== 'note' ? 'main canvas-main' : 'main'}>
          {mainView === 'graph' ? (
            <GraphView
              key={graphOpen.id}
              index={index}
              indexVersion={indexVersion}
              current={note?.path ?? null}
              initialLocal={graphOpen.local}
              onOpenNote={openNote}
              onSelectNote={setCanvasNote}
            />
          ) : mainView === 'canvas' && canvas ? (
            <>
              <div className="canvas-header">
                <h1 id="canvas-title">{canvasName(canvas.path)}</h1>
                <button type="button" className="icon-btn" aria-label="Move canvas to Trash" title="Move canvas to Trash" onClick={() => setDialog('trash-canvas')}>
                  <Icon name="trash" />
                </button>
              </div>
              <CanvasView
                key={`${canvas.path}:${canvasOpenId}`}
                vault={state.vault}
                snapshot={canvas}
                index={index}
                indexVersion={indexVersion}
                flushRef={flushRef}
                onOpenNote={openNote}
                onCreateNote={(name) => createNoteAt(name, false)}
                onSelectNote={setCanvasNote}
                onConflict={onCanvasConflict}
                onSaved={() => {
                  recordChange(Date.now());
                  setSaveFailure((f) => (f && canvas && f.path === canvas.path ? null : f));
                }}
                onSaveError={onSaveError}
                onToast={setToast}
                onPromote={(from, to) => void startPromote(from, to)}
                loadImage={loadImage}
              />
            </>
          ) : (
          <NotePane
            onAddImages={addImages}
            loadImage={loadImage}
            vault={state.vault}
            note={note}
            error={noteError}
            hasNotes={state.tree.length > 0}
            mode={prefs.mode}
            openId={openId}
            flushRef={flushRef}
            resolver={index.resolver}
            noteText={(p) => index.get(p)?.content ?? null}
            indexVersion={indexVersion}
            onMode={setMode}
            onNewNote={() => run('new-note')}
            onImportFile={(f) => void startImport(f)}
            onTrash={() => setDialog('trash')}
            onHistory={async()=>{if(await ensureSaved())setDialog('history');}}
            onRename={() => {
              setDialogError(null);
              setDialog('rename');
            }}
            onAskClaude={() => void openAsk()}
            onPasteReply={() => void openReply()}
            awaitingReply={awaitingReply === note?.path}
            onDismissAwaiting={() => setAwaitingReply(null)}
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
            onSaved={(path, content, hash) => {
              onSaved(path, content, hash);
              setUndo((u) => (u && u.path === path ? null : u)); // edited after Apply: Undo would refuse anyway
            }}
            onConflict={onConflict}
            onSaveError={onSaveError}
          />
          )}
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
            <Inspector vault={state.vault} index={index} note={inspectorNote} indexVersion={indexVersion} onOpen={openNote} />
          </aside>
        )}
        {compact && overlay && <div className="scrim" onClick={() => setOverlay(null)} aria-hidden="true" />}
      </div>

      <PromptDialog
        title="New note"
        label="Name"
        hint="Type Folder/Name to file it in a folder."
        open={dialog === 'new'}
        initial={newIn ? `${newIn}/${untitledName(index.paths.filter((p) => p.startsWith(`${newIn}/`)).map((p) => p.slice(newIn.length + 1)))}` : untitledName(index.paths)}
        confirmLabel="Create"
        error={dialogError}
        onSubmit={createNoteAt}
        onClose={() => {
          setDialog(null);
          setNewIn('');
        }}
      />
      <Dialog title={folder ? `Folder “${folderName(folder)}”` : 'Folder'} open={dialog === 'folder-actions'} onClose={() => setDialog(null)}>
        {folder !== null && (
          <div className="folder-actions">
            <button type="button" className="btn" onClick={() => newNoteIn(folder)}>
              <Icon name="note" /> New note in this folder
            </button>
            <button type="button" className="btn" onClick={() => newFolderIn(folder)}>
              <Icon name="folder-plus" /> New folder inside
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDialogError(null);
                setDialog('rename-folder');
              }}
            >
              <Icon name="pencil" /> Rename or move
            </button>
            <button type="button" className="btn danger-text" onClick={() => setDialog('trash-folder')}>
              <Icon name="trash" /> Move to Trash
            </button>
          </div>
        )}
      </Dialog>
      <PromptDialog
        title="New folder"
        label="Folder name"
        hint="Type Folder/Name to put it inside another folder."
        open={dialog === 'new-folder'}
        initial={newIn ? `${newIn}/New folder` : 'New folder'}
        confirmLabel="Create"
        error={dialogError}
        onSubmit={createFolder}
        onClose={() => setDialog(null)}
      />
      <PromptDialog
        title="Rename or move folder"
        label="Folder name (use / to put it inside another folder)"
        open={dialog === 'rename-folder'}
        initial={folder ?? ''}
        confirmLabel="Rename"
        error={dialogError}
        onSubmit={startFolderRename}
        onClose={() => setDialog(null)}
      />
      <Dialog title="Update links?" open={dialog === 'rename-folder-confirm'} onClose={() => setDialog(null)}>
        {folderPlan && (
          <>
            <p>
              {folderPlan.affected.filter((a) => !a.path.startsWith(`${folderPlan.from}/`)).length} note(s) outside the folder link to notes in “
              {folderName(folderPlan.from)}”. Update their links so they keep working?
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={() => finishFolderRename(folderPlan, false)}>
                Move only
              </button>
              <button type="button" className="btn primary" onClick={() => finishFolderRename(folderPlan, true)}>
                Move and update links
              </button>
            </div>
          </>
        )}
      </Dialog>
      <ConfirmDialog
        title="Move folder to Trash?"
        message={
          folder
            ? `“${folderName(folder)}” and everything in it (${index.paths.filter((p) => p.startsWith(`${folder}/`)).length} note(s)) moves to the Trash. You can restore each note from there.`
            : ''
        }
        open={dialog === 'trash-folder'}
        confirmLabel="Move to Trash"
        destructive
        onConfirm={() => void trashFolder()}
        onClose={() => setDialog(null)}
      />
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
          void createNoteAt(name).then((path) => {
            if (!path) setDialog('new');
          });
        }}
        onClose={() => setDialog(null)}
      />
      <PromptDialog
        title="New canvas"
        label="Canvas name"
        open={dialog === 'new-canvas'}
        initial=""
        confirmLabel="Create"
        error={dialogError}
        onSubmit={createCanvas}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        title="Move canvas to Trash?"
        message={canvas ? `The canvas “${canvasName(canvas.path)}” will be moved to the vault’s Trash. Notes on it are not affected.` : ''}
        open={dialog === 'trash-canvas'}
        confirmLabel="Move to Trash"
        destructive
        onConfirm={trashCanvas}
        onClose={() => setDialog(null)}
      />
      {promote && (
        <PromoteDialog
          open={dialog === 'promote'}
          from={promote.from}
          to={promote.to}
          content={promote.snapshot.content}
          linkText={promote.linkText}
          onSubmit={(name) => void finishPromote(name)}
          onClose={() => setDialog(null)}
        />
      )}
      <InstallGuideDialog
        open={dialog === 'install'}
        onClose={() => setDialog(null)}
        {...(showInstallHint
          ? {
              onNever: () => {
                dismissInstallHint();
                setInstallHidden(true);
                setDialog(null);
              },
            }
          : {})}
      />
      <StorageFixDialog
        open={dialog === 'storage-fix'}
        onClose={() => setDialog(null)}
        fix={storageFixKind(state.status === 'ready' ? state.blockedReason : undefined, runningInFrame())}
        {...(state.status === 'ready' && state.blockedReason !== undefined ? { reason: state.blockedReason } : {})}
      />
      <SettingsPanel
        open={dialog === 'settings'}
        onClose={() => setDialog(null)}
        onRebuildIndex={rebuildIndex}
        onOpenTrash={() => setDialog('trash-browser')}
        vault={state.vault}
        onRecovery={async (path) => { setDialog(null); await reload(); await rebuildIndex(); if(path.endsWith('.canvas'))await openCanvas(path);else if(path.toLowerCase().endsWith('.md'))await openNote(path);else setToast('Recovered as '+path); }}
        onOpenFinding={(f) => {
          setDialog(null);
          if (f.path.endsWith('.canvas')) void openCanvas(f.path);
          else void openNote(f.path);
        }}
        backup={{ lastExport: backupState.lastExport, busy: backupBusy, onExport: () => void exportVault(), onImportFile: (f) => void startImport(f) }}
        onInstallHelp={() => setDialog('install')}
        onOpenAIIntegrations={() => setDialog('ai-integrations')}
        sync={{ status: sync.status, onConnect: sync.connect, onSyncNow: () => void sync.syncNow(), onDisconnect: () => void sync.disconnect() }}
        />
      <NoteHistory open={dialog==='history'} vault={state.vault} note={note} onClose={()=>setDialog(null)} onRestored={path=>{setDialog(null);void (async()=>{await reload();await rebuildIndex();await openNote(path);})();}}/>
      <AIIntegrations open={dialog === 'ai-integrations'} onClose={() => setDialog(null)} vault={state.vault} />
      <AskClaudePanel
        open={dialog === 'ask-claude'}
        initial={askInitial}
        index={index}
        vault={state.vault}
        target={handoffTarget}
        onClose={() => setDialog(null)}
        onToast={setToast}
        onSent={(paths) => setAwaitingReply(note && paths.includes(note.path) ? note.path : null)}
      />
      <ReplyDialog
        open={dialog === 'reply'}
        base={reply?.base ?? null}
        notice={reply?.notice ?? null}
        error={reply?.error ?? null}
        busy={reply?.busy ?? false}
        onApply={(c) => void applyFromReply(c)}
        onSaveAsNew={(c) => void saveReplyAsNew(c)}
        onClose={() => {
          setDialog(null);
          setReply(null);
        }}
      />
      <TrashDialog
        open={dialog === 'trash-browser'}
        vault={state.vault}
        onClose={() => setDialog(null)}
        onToast={setToast}
        onChanged={(restored, kind) => {
          void (async () => {
            await refreshTrash();
            void storageMon.check();
            if (!restored) return;
            await reload();
            await rebuildIndex();
            await refreshCanvases();
            if (kind === 'image') return;
            setDialog(null);
            if (kind === 'canvas') await openCanvas(restored);
            else await openNote(restored);
          })();
        }}
      />
      {importing && (
        <ImportDialog
          open={dialog === 'import'}
          fileName={importing.fileName}
          plan={importing.plan}
          progress={importing.progress}
          onConfirm={() => void finishImport()}
          onClose={() => {
            if (importing.progress) return;
            setDialog(null);
            setImporting(null);
          }}
        />
      )}
      {undo ? (
        <div className="toast toast-action" role="status" data-testid="undo-toast">
          <span>Applied — the previous version is in the Trash</span>
          <button type="button" className="toast-btn" onClick={() => void undoFromReply()}>
            Undo
          </button>
          <button type="button" className="toast-btn" aria-label="Dismiss" onClick={() => setUndo(null)}>
            ✕
          </button>
        </div>
      ) : (
        toast && (
          <div className="toast" role="status" data-testid="toast">
            {toast}
          </div>
        )
      )}
    </div>
  );
}
