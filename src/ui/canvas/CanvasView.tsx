import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type PointerEvent } from 'react';
import { useAutosave } from '../../app/useAutosave';
import { edgeEndpoints, fitRect, intersects, toWorld, zoomAt, type Viewport } from '../../canvas/geometry';
import { History } from '../../canvas/history';
import { arrangeGrid, arrangeStack, snap } from '../../canvas/layout';
import { bounds, newId, nodesInGroup, parseCanvas, removeNodes, serializeCanvas, type CanvasDoc, type CanvasNode, type Rect } from '../../canvas/model';
import { renderNote } from '../../notes/markdown';
import { useVaultImages, type LoadImage } from '../vaultImages';
import type { NoteIndex } from '../../notes/noteIndex';
import { noteTitle } from '../../vault/tree';
import type { NoteSnapshot, Vault } from '../../vault/vault';
import { PromptDialog } from '../Dialog';
import { QuickSwitcher } from '../QuickSwitcher';

interface Props {
  vault: Vault;
  snapshot: NoteSnapshot; // the canvas file as read
  index: NoteIndex;
  indexVersion: number;
  flushRef: MutableRefObject<(() => Promise<boolean>) | null>;
  onOpenNote: (path: string) => void;
  onCreateNote: (name: string) => Promise<string | null>;
  onSelectNote: (path: string | null) => void;
  onConflict: (path: string, conflictPath: string) => void;
  /** Called after each successful save. */
  onSaved?: () => void;
  onSaveError?: (path: string, error: unknown, content: string) => void;
  onToast: (msg: string) => void;
  /** Offer to turn a connection between two note cards into a named relationship (explicit, confirmed). */
  onPromote: (from: string, to: string) => void;
  /** Loads images that note and text cards show. */
  loadImage?: LoadImage | undefined;
}

type Gesture =
  | { kind: 'pan'; start: Viewport; sx: number; sy: number; moved: boolean; clearOnTap: boolean }
  | { kind: 'pinch'; start: Viewport; dist: number; mx: number; my: number }
  | { kind: 'drag'; wx: number; wy: number; orig: Map<string, { x: number; y: number }>; before: CanvasDoc; moved: boolean }
  | { kind: 'resize'; id: string; wx: number; wy: number; orig: Rect; before: CanvasDoc; moved: boolean }
  | { kind: 'marquee'; wx: number; wy: number; cx: number; cy: number; additive: boolean };

const DEFAULT_SIZE = { file: { width: 320, height: 240 }, text: { width: 260, height: 140 } };
const VIEW_KEY = (p: string) => `atlas.canvas.view:${p}`;

export function CanvasView(p: Props) {
  const parsed = useMemo(() => parseCanvas(p.snapshot.content), [p.snapshot.content]);
  const readOnly = parsed.errors.length > 0;
  const [doc, setDoc] = useState<CanvasDoc>(parsed.doc);
  const [selection, setSelection] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [snapOn, setSnapOn] = useState(true);
  const [picker, setPicker] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [view, setView] = useState<Viewport>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(VIEW_KEY(p.snapshot.path)) ?? 'null');
      if (v && [v.x, v.y, v.zoom].every(Number.isFinite)) return v;
    } catch {
      /* ignore */
    }
    return { x: 80, y: 80, zoom: 1 };
  });
  const history = useRef(new History<CanvasDoc>());
  const [, force] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  // Images in note and text cards (rendered as <img data-vault-ref>), loaded from the vault.
  useVaultImages(container, p.loadImage, [doc, p.indexVersion, editing]);
  const pointers = useRef(new Map<number, { x: number; y: number; type: string }>());
  const gesture = useRef<Gesture | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const viewRef = useRef(view);
  viewRef.current = view;

  const { setText, status, flush } = useAutosave({
    save: (path, content, hash) => p.vault.saveCanvas(path, content, hash),
    path: p.snapshot.path,
    initialContent: p.snapshot.content,
    initialHash: p.snapshot.hash,
    delayMs: 600,
    onSaved: () => p.onSaved?.(),
    onConflict: (path, conflictPath) => p.onConflict(path, conflictPath),
    onError: (path, e, content) => p.onSaveError?.(path, e, content),
  });

  useEffect(() => {
    p.flushRef.current = flush;
    return () => {
      if (p.flushRef.current === flush) p.flushRef.current = null;
    };
  }, [flush, p.flushRef]);

  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY(p.snapshot.path), JSON.stringify(view)); } catch { /* preferences are optional */ }
  }, [view, p.snapshot.path]);

  // ── Document updates ──────────────────────────────────────────────
  const commit = useCallback(
    (next: CanvasDoc, before: CanvasDoc | null = docRef.current) => {
      if (readOnly) return;
      if (before) history.current.push(before);
      docRef.current = next;
      setDoc(next);
      setText(serializeCanvas(next));
      force((n) => n + 1);
    },
    [readOnly, setText],
  );
  const live = (next: CanvasDoc) => {
    docRef.current = next;
    setDoc(next);
  };

  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc]);
  const selectedNodes = selection.map((id) => byId.get(id)).filter((n): n is CanvasNode => !!n);
  const single = selectedNodes.length === 1 ? selectedNodes[0]! : null;
  const edge = selection.length === 1 ? doc.edges.find((e) => e.id === selection[0]) : undefined;
  const edgeEnds = edge ? ([byId.get(edge.fromNode), byId.get(edge.toNode)] as const) : null;
  const promotable =
    edgeEnds && edgeEnds[0]?.type === 'file' && edgeEnds[1]?.type === 'file' && edgeEnds[0].file && edgeEnds[1].file && p.index.get(edgeEnds[0].file) && p.index.get(edgeEnds[1].file)
      ? { from: edgeEnds[0].file, to: edgeEnds[1].file }
      : null;

  useEffect(() => {
    p.onSelectNote(single?.type === 'file' ? (single.file ?? null) : null);
    // eslint-disable-next-line
  }, [single?.id, single?.file]);

  // ── Placement helpers ─────────────────────────────────────────────
  const viewCentre = () => {
    const el = container.current;
    const w = toWorld(viewRef.current, (el?.clientWidth ?? 800) / 2, (el?.clientHeight ?? 600) / 2);
    return { x: snap(w.x), y: snap(w.y) };
  };
  const freeSpot = (w: number, h: number) => {
    let { x, y } = viewCentre();
    x -= snap(w / 2);
    y -= snap(h / 2);
    for (let i = 0; i < 50 && docRef.current.nodes.some((n) => n.type !== 'group' && intersects(n, { x, y, width: w, height: h })); i++) {
      x += 40;
      y += 40;
    }
    return { x, y };
  };

  const addNode = (node: { type: CanvasNode['type']; width: number; height: number; file?: string; text?: string }) => {
    const pos = freeSpot(node.width, node.height);
    const n = { ...node, id: newId(), ...pos } as CanvasNode;
    commit({ ...docRef.current, nodes: [...docRef.current.nodes, n] });
    setSelection([n.id]);
    return n;
  };

  const addNoteCard = (path: string) => {
    setPicker(false);
    addNode({ type: 'file', file: path, ...DEFAULT_SIZE.file });
  };
  const addTextCard = () => {
    const n = addNode({ type: 'text', text: '', ...DEFAULT_SIZE.text });
    setEditing(n.id);
  };

  const groupSelection = () => {
    const nodes = selectedNodes.filter((n) => n.type !== 'group');
    const b = bounds(nodes);
    if (!b) return;
    const g: CanvasNode = { id: newId(), type: 'group', label: 'Group', x: snap(b.x - 40), y: snap(b.y - 60), width: snap(b.width + 80), height: snap(b.height + 100) };
    commit({ ...docRef.current, nodes: [g, ...docRef.current.nodes] });
    setSelection([g.id]);
  };

  const connect = () => {
    if (selectedNodes.length !== 2) return;
    const [a, b] = selectedNodes as [CanvasNode, CanvasNode];
    if (docRef.current.edges.some((e) => e.fromNode === a.id && e.toNode === b.id)) return p.onToast('These cards are already connected.');
    commit({ ...docRef.current, edges: [...docRef.current.edges, { id: newId(), fromNode: a.id, toNode: b.id }] });
  };

  const arrange = (mode: 'grid' | 'column' | 'row') => {
    const targets = (selectedNodes.length > 1 ? selectedNodes : doc.nodes).filter((n) => n.type !== 'group');
    const pos = mode === 'grid' ? arrangeGrid(targets) : arrangeStack(targets, mode);
    commit({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (pos.has(n.id) ? { ...n, ...pos.get(n.id)! } : n)) });
  };

  const deleteSelection = () => {
    if (!selection.length) return;
    const ids = new Set(selection);
    const cards = doc.nodes.filter((n) => ids.has(n.id)).length;
    commit(removeNodes(docRef.current, ids));
    setSelection([]);
    p.onToast(cards ? `Removed ${cards} card(s) from the canvas. Notes are not deleted. Undo with ⌘Z.` : 'Removed connection. Undo with ⌘Z.');
  };

  const undo = () => {
    const prev = history.current.undo(docRef.current);
    if (prev) {
      docRef.current = prev;
      setDoc(prev);
      setText(serializeCanvas(prev));
    }
  };
  const redo = () => {
    const next = history.current.redo(docRef.current);
    if (next) {
      docRef.current = next;
      setDoc(next);
      setText(serializeCanvas(next));
    }
  };

  const fit = () => {
    const el = container.current;
    if (el) setView(fitRect(bounds(doc.nodes), el.clientWidth, el.clientHeight));
  };

  const setNode = (id: string, patch: Partial<CanvasNode>) =>
    commit({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });

  // ── Pointer gestures (touch, Pencil, mouse) ───────────────────────
  const local = (e: { clientX: number; clientY: number }) => {
    const r = container.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const startPinch = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return;
    const g = gesture.current;
    if (g && (g.kind === 'drag' || g.kind === 'resize') && g.moved) commit(docRef.current, g.before);
    gesture.current = { kind: 'pinch', start: viewRef.current, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    setMarquee(null);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('textarea, input, button, .canvas-toolbar')) return;
    const pt = local(e);
    pointers.current.set(e.pointerId, { ...pt, type: e.pointerType });
    try {
      container.current?.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort; the gesture still works without it */
    }
    container.current?.focus({ preventScroll: true });
    if (pointers.current.size >= 2) return startPinch();

    const w = toWorld(viewRef.current, pt.x, pt.y);
    const target = e.target as HTMLElement;
    const additive = e.shiftKey || e.metaKey;

    const handle = target.closest<HTMLElement>('[data-resize]');
    if (handle && !readOnly) {
      const node = byId.get(handle.dataset.resize!)!;
      gesture.current = { kind: 'resize', id: node.id, wx: w.x, wy: w.y, orig: { ...node }, before: docRef.current, moved: false };
      return;
    }
    const edgeEl = target.closest<HTMLElement>('[data-edge-id]');
    if (edgeEl) {
      setSelection([edgeEl.dataset.edgeId!]);
      setEditing(null);
      return;
    }
    const nodeEl = target.closest<HTMLElement>('[data-node-id]');
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId!;
      if (editing && editing !== id) setEditing(null);
      let sel = selection;
      if (additive) sel = selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
      else if (!selection.includes(id)) sel = [id];
      setSelection(sel);
      if (readOnly) return;
      // Dragging a group carries the cards inside it.
      const moving = new Set<string>();
      for (const sid of sel) {
        const n = byId.get(sid);
        if (!n) continue;
        moving.add(n.id);
        if (n.type === 'group') nodesInGroup(docRef.current, n).forEach((c) => moving.add(c.id));
      }
      const orig = new Map([...moving].map((mid) => [mid, { x: byId.get(mid)!.x, y: byId.get(mid)!.y }]));
      gesture.current = { kind: 'drag', wx: w.x, wy: w.y, orig, before: docRef.current, moved: false };
      return;
    }
    setEditing(null);
    if (e.pointerType === 'pen' || (e.pointerType === 'mouse' && e.shiftKey)) {
      gesture.current = { kind: 'marquee', wx: w.x, wy: w.y, cx: w.x, cy: w.y, additive };
    } else {
      gesture.current = { kind: 'pan', start: viewRef.current, sx: pt.x, sy: pt.y, moved: false, clearOnTap: !additive };
    }
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const pt = local(e);
    pointers.current.set(e.pointerId, { ...pt, type: e.pointerType });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const zoomed = zoomAt(g.start, g.mx, g.my, g.start.zoom * (dist / g.dist));
      setView({ ...zoomed, x: zoomed.x + (mx - g.mx), y: zoomed.y + (my - g.my) });
      return;
    }
    if (g.kind === 'pan') {
      const dx = pt.x - g.sx;
      const dy = pt.y - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      setView({ ...g.start, x: g.start.x + dx, y: g.start.y + dy });
      return;
    }
    const w = toWorld(viewRef.current, pt.x, pt.y);
    if (g.kind === 'marquee') {
      g.cx = w.x;
      g.cy = w.y;
      setMarquee({ x: Math.min(g.wx, w.x), y: Math.min(g.wy, w.y), width: Math.abs(w.x - g.wx), height: Math.abs(w.y - g.wy) });
      return;
    }
    let dx = w.x - g.wx;
    let dy = w.y - g.wy;
    if (!g.moved && Math.abs(dx) + Math.abs(dy) < 3 / viewRef.current.zoom) return;
    g.moved = true;
    if (snapOn) {
      dx = snap(dx);
      dy = snap(dy);
    }
    if (g.kind === 'drag') {
      live({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (g.orig.has(n.id) ? { ...n, x: g.orig.get(n.id)!.x + dx, y: g.orig.get(n.id)!.y + dy } : n)) });
    } else {
      const width = Math.max(120, g.orig.width + dx);
      const height = Math.max(60, g.orig.height + dy);
      live({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (n.id === g.id ? { ...n, width, height } : n)) });
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === 'pinch') {
      // Lifting one finger of a pinch: continue as a pan with the remaining finger, if any.
      const rest = [...pointers.current.values()][0];
      gesture.current = rest ? { kind: 'pan', start: viewRef.current, sx: rest.x, sy: rest.y, moved: true, clearOnTap: false } : null;
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (!g) return;
    if ((g.kind === 'drag' || g.kind === 'resize') && g.moved) commit(docRef.current, g.before);
    if (g.kind === 'pan' && !g.moved && g.clearOnTap) setSelection([]);
    if (g.kind === 'marquee') {
      const rect = { x: Math.min(g.wx, g.cx), y: Math.min(g.wy, g.cy), width: Math.abs(g.cx - g.wx), height: Math.abs(g.cy - g.wy) };
      const hit = docRef.current.nodes.filter((n) => intersects(rect, n) && n.type !== 'group').map((n) => n.id);
      setSelection(g.additive ? [...new Set([...selection, ...hit])] : hit);
      setMarquee(null);
    }
  };

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, v.zoom * Math.exp(-e.deltaY * 0.01)));
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Listens on the whole canvas area (toolbar included), so shortcuts still work after a toolbar tap.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest('textarea, input, dialog')) return;
    if (t.closest('button') && (e.key === 'Enter' || e.key === ' ')) return; // let the button activate
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelection(doc.nodes.map((n) => n.id));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteSelection();
    } else if (e.key === 'Escape') {
      setSelection([]);
    } else if (e.key === 'Enter' && single) {
      e.preventDefault();
      if (single.type === 'file' && single.file) p.onOpenNote(single.file);
      if (single.type === 'text') setEditing(single.id);
    } else if (e.key.startsWith('Arrow') && selectedNodes.length) {
      e.preventDefault();
      const step = e.shiftKey ? 100 : 20;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const ids = new Set(selection);
      commit({ ...docRef.current, nodes: docRef.current.nodes.map((n) => (ids.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) });
    }
  };

  // ── Render ────────────────────────────────────────────────────────
  const resolve = (t: string) => p.index.resolver.resolve(t);
  // eslint-disable-next-line
  const noteHtml = useMemo(() => new Map<string, string>(), [p.indexVersion, p.index]);
  const htmlFor = (path: string) => {
    if (!noteHtml.has(path)) {
      const n = p.index.get(path);
      noteHtml.set(path, n ? renderNote(n.content, { resolve }) : '');
    }
    return noteHtml.get(path)!;
  };

  const groups = doc.nodes.filter((n) => n.type === 'group');
  const cards = doc.nodes.filter((n) => n.type !== 'group');
  const canGroup = selectedNodes.filter((n) => n.type !== 'group').length > 0;

  const renderNode = (n: CanvasNode) => {
    const selected = selection.includes(n.id);
    const cls = `canvas-node ${n.type} ${selected ? 'selected' : ''}`;
    const style = { left: n.x, top: n.y, width: n.width, height: n.height };
    let body;
    if (n.type === 'group') {
      body = <div className="group-label">{n.label || 'Group'}</div>;
    } else if (n.type === 'file') {
      const exists = !!(n.file && p.index.get(n.file));
      body = exists ? (
        <>
          <div className="card-title">{noteTitle(n.file!)}</div>
          <div className="card-body markdown" data-note-path={n.file} dangerouslySetInnerHTML={{ __html: htmlFor(n.file!) }} />
        </>
      ) : (
        <div className="card-missing">
          <strong>Note not found</strong>
          <span className="mono">{n.file}</span>
          <span className="small">It may have been moved to Trash. The card is kept until you remove it.</span>
        </div>
      );
    } else if (editing === n.id) {
      body = (
        <textarea
          className="card-edit"
          autoFocus
          aria-label="Card text"
          defaultValue={n.text ?? ''}
          onBlur={(e) => {
            setEditing(null);
            if (e.target.value !== (n.text ?? '')) setNode(n.id, { text: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
          }}
        />
      );
    } else {
      body = n.text ? (
        <div className="card-body markdown" dangerouslySetInnerHTML={{ __html: renderNote(n.text, { resolve }) }} />
      ) : (
        <div className="card-body muted">Empty text card</div>
      );
    }
    return (
      <div
        key={n.id}
        className={cls}
        style={style}
        data-node-id={n.id}
        data-testid={`card-${n.type}`}
        aria-label={n.type === 'file' ? `Note card ${n.file ? noteTitle(n.file) : ''}` : n.type === 'group' ? `Group ${n.label ?? ''}` : 'Text card'}
        onDoubleClick={() => {
          if (n.type === 'file' && n.file) p.onOpenNote(n.file);
          if (n.type === 'text' && !readOnly) setEditing(n.id);
        }}
      >
        {body}
        {selected && single?.id === n.id && !readOnly && <div className="resize-handle" data-resize={n.id} aria-hidden="true" />}
      </div>
    );
  };

  return (
    <div className="canvas-wrap" onKeyDown={onKeyDown}>
      <div className="canvas-toolbar" role="toolbar" aria-label="Canvas tools">
        <button type="button" className="tool" disabled={readOnly} onClick={() => setPicker(true)}>
          + Note
        </button>
        <button type="button" className="tool" disabled={readOnly} onClick={addTextCard}>
          + Text
        </button>
        <span className="tool-sep" />
        <button type="button" className="tool" disabled={readOnly || !canGroup} onClick={groupSelection}>
          Group
        </button>
        <button type="button" className="tool" disabled={readOnly || selectedNodes.length !== 2} onClick={connect} title="Draw a visual connection. It does not create a link in your notes.">
          Connect
        </button>
        <span className="tool-sep" />
        <button type="button" className="tool" disabled={readOnly || !cards.length} onClick={() => arrange('grid')} title="Arrange selected cards (or all) in a grid">
          Grid
        </button>
        <button type="button" className="tool" disabled={readOnly || !cards.length} onClick={() => arrange('column')}>
          Column
        </button>
        <button type="button" className="tool" disabled={readOnly || !cards.length} onClick={() => arrange('row')}>
          Row
        </button>
        <span className="tool-sep" />
        {single?.type === 'file' && single.file && (
          <button type="button" className="tool" onClick={() => p.onOpenNote(single.file!)}>
            Open note
          </button>
        )}
        {single?.type === 'text' && !readOnly && (
          <button type="button" className="tool" onClick={() => setEditing(single.id)}>
            Edit text
          </button>
        )}
        {single?.type === 'group' && !readOnly && (
          <button
            type="button"
            className="tool"
            onClick={() => setRenaming(single.id)}
          >
            Rename group
          </button>
        )}
        {promotable && (
          <button
            type="button"
            className="tool"
            onClick={() => p.onPromote(promotable.from, promotable.to)}
            title="Write this connection into the note as a named relationship. Asks first."
          >
            Make relationship…
          </button>
        )}
        <button type="button" className="tool" disabled={readOnly || !selection.length} onClick={deleteSelection} aria-label="Remove from canvas">
          Remove
        </button>
        <span className="tool-sep" />
        <button type="button" className="tool" disabled={!history.current.canUndo} onClick={undo} aria-label="Undo">
          Undo
        </button>
        <button type="button" className="tool" disabled={!history.current.canRedo} onClick={redo} aria-label="Redo">
          Redo
        </button>
        <button type="button" className="tool" onClick={fit}>
          Fit
        </button>
        <button type="button" className="tool" aria-pressed={snapOn} onClick={() => setSnapOn((s) => !s)}>
          Snap
        </button>
        <span className="tool-status" data-testid="canvas-status">
          {readOnly ? 'Read-only' : status === 'saved' ? 'Saved' : status === 'error' ? 'Not saved' : 'Saving…'} · {Math.round(view.zoom * 100)}%
        </span>
      </div>
      {readOnly && (
        <div className="banner" role="alert">
          <span>
            This canvas file has problems, so it is open read-only to avoid losing anything: {parsed.errors.slice(0, 3).join('; ')}
            {parsed.errors.length > 3 ? '…' : ''}
          </span>
        </div>
      )}
      <div
        ref={container}
        className="canvas"
        tabIndex={0}
        role="application"
        aria-label="Canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${20 * view.zoom}px ${20 * view.zoom}px` }}
      >
        <div className="canvas-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {groups.map(renderNode)}
          <svg className="canvas-edges" width="1" height="1" aria-hidden="false">
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" className="arrow-head" />
              </marker>
            </defs>
            {doc.edges.map((e) => {
              const a = byId.get(e.fromNode);
              const b = byId.get(e.toNode);
              if (!a || !b) return null;
              const { from, to } = edgeEndpoints(a, b);
              const sel = selection.includes(e.id);
              return (
                <g key={e.id} data-edge-id={e.id} data-testid="edge" className={sel ? 'edge selected' : 'edge'}>
                  <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="edge-hit" />
                  <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="edge-line" markerEnd="url(#arrow)" />
                  {e.label && (
                    <text x={(from.x + to.x) / 2} y={(from.y + to.y) / 2 - 6} className="edge-label">
                      {e.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {cards.map(renderNode)}
          {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />}
        </div>
        {doc.nodes.length === 0 && (
          <div className="canvas-empty">
            <p>This canvas is empty.</p>
            <p className="muted small">Add note cards or text cards. Drag to move, pinch to zoom. Use the Pencil to select an area.</p>
          </div>
        )}
      </div>
      <PromptDialog
        title="Rename group"
        label="Group name"
        open={renaming !== null}
        initial={(renaming && byId.get(renaming)?.label) || 'Group'}
        confirmLabel="Rename"
        onSubmit={(v) => {
          if (renaming) setNode(renaming, { label: v.trim() || 'Group' });
          setRenaming(null);
        }}
        onClose={() => setRenaming(null)}
      />
      <QuickSwitcher
        open={picker}
        title="Add note to canvas"
        paths={p.index.paths}
        recents={[]}
        onOpen={addNoteCard}
        onCreate={async (name) => {
          const path = await p.onCreateNote(name);
          if (path) addNoteCard(path);
        }}
        onClose={() => setPicker(false)}
      />
    </div>
  );
}
