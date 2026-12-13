import { forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { fitRect, zoomAt, type Viewport } from '../../canvas/geometry';
import { buildGraph, DEFAULT_FILTER, localGraph, type GraphFilter } from '../../graph/model';
import { draw, hitTest, relationColor, type Palette, type Positions } from '../../graph/render';
import type { NoteIndex } from '../../notes/noteIndex';
import { noteTitle } from '../../vault/tree';

interface Props {
  index: NoteIndex;
  indexVersion: number;
  /** The note the local graph centres on (the last opened note). */
  current: string | null;
  /** Start in local mode (opened from "Local graph"). */
  initialLocal: boolean;
  onOpenNote: (path: string) => void;
  onSelectNote: (path: string | null) => void;
}

type SimNode = SimulationNodeDatum & { id: string };
type Gesture = { kind: 'pan'; start: Viewport; sx: number; sy: number; moved: boolean } | { kind: 'pinch'; start: Viewport; dist: number; mx: number; my: number };

const FILTER_KEY = 'atlas.graph.filter';

function loadFilter(): GraphFilter {
  try {
    const f = JSON.parse(localStorage.getItem(FILTER_KEY) ?? 'null');
    return { ...DEFAULT_FILTER, ...(f && typeof f === 'object' ? f : {}), search: '' };
  } catch {
    return DEFAULT_FILTER;
  }
}

function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim() || '#888';
  return { fg: v('--fg'), muted: v('--muted'), border: v('--border'), accent: v('--accent'), surface: v('--surface'), relations: [v('--accent'), v('--ok'), v('--danger'), v('--warn-fg')] };
}

export function GraphView(p: Props) {
  const [filter, setFilter] = useState<GraphFilter>(loadFilter);
  const [local, setLocal] = useState(p.initialLocal && !!p.current);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const container = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pos = useRef<Positions>(new Map());
  const size = useRef({ w: 0, h: 0 });
  const [palette, setPalette] = useState<Palette | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitted = useRef(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);

  useEffect(() => {
    const { search: _search, ...rest } = filter;
    localStorage.setItem(FILTER_KEY, JSON.stringify(rest));
  }, [filter]);

  const centre = local && p.current ? p.current : null;
  const data = useMemo(() => {
    const g = buildGraph(p.index, filter);
    return centre ? localGraph(g, centre, depth) : g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.index, p.indexVersion, filter, centre, depth]);
  const relationNames = useMemo(() => [...new Set(data.edges.filter((e) => e.kind === 'relation').map((e) => e.name ?? ''))].sort(), [data]);
  const noteCount = data.nodes.filter((n) => n.kind === 'note').length;
  const tagCount = data.nodes.length - noteCount;

  // Keep the selection valid and tell the inspector.
  const selectedNode = selected ? data.nodes.find((n) => n.id === selected) : undefined;
  useEffect(() => {
    p.onSelectNote(selectedNode?.kind === 'note' ? selectedNode.id : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNode?.id]);

  // ── Drawing ──────────────────────────────────────────────────────
  const frame = useRef(0);
  const stateRef = useRef({ data, selected, relationNames, palette });
  stateRef.current = { data, selected, relationNames, palette };
  const paint = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvasRef.current;
      const ctx = c?.getContext('2d');
      const s = stateRef.current;
      if (!c || !ctx || !s.palette) return;
      draw(ctx, { nodes: s.data.nodes, edges: s.data.edges, pos: pos.current, view: viewRef.current, width: size.current.w, height: size.current.h, dpr: window.devicePixelRatio || 1, selected: s.selected, palette: s.palette, relationNames: s.relationNames });
    });
  }, []);
  useEffect(paint, [paint, view, selected, data, palette]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => container.current && setPalette(readPalette(container.current));
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const fit = useCallback(() => {
    const pts = [...pos.current.values()];
    if (!pts.length) return;
    const xs = pts.map((q) => q.x);
    const ys = pts.map((q) => q.y);
    const r = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    setView(fitRect(r, size.current.w, size.current.h, 40));
  }, []);

  useEffect(() => {
    const el = container.current;
    const c = canvasRef.current;
    if (!el || !c) return;
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: el.clientWidth, h: el.clientHeight };
      c.width = Math.round(el.clientWidth * dpr);
      c.height = Math.round(el.clientHeight * dpr);
      c.style.width = `${el.clientWidth}px`;
      c.style.height = `${el.clientHeight}px`;
      // Until the first layout is fitted, keep the world origin (where the layout settles) in the middle.
      if (!fitted.current) setView((v) => ({ ...v, x: el.clientWidth / 2, y: el.clientHeight / 2 }));
      paint();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [paint]);

  // ── Layout (d3-force); positions survive filter changes ──────────
  useEffect(() => {
    const nodes: SimNode[] = data.nodes.map((n) => ({ id: n.id, ...(pos.current.get(n.id) ?? {}) }));
    const links: SimulationLinkDatum<SimNode>[] = data.edges.map((e) => ({ source: e.source, target: e.target }));
    const sim: Simulation<SimNode, undefined> = forceSimulation(nodes)
      .force('link', forceLink<SimNode, SimulationLinkDatum<SimNode>>(links).id((d) => d.id).distance(70))
      .force('charge', forceManyBody().strength(-160).distanceMax(500))
      .force('x', forceX(0).strength(0.04))
      .force('y', forceY(0).strength(0.04))
      .alphaMin(0.02);
    const sync = () => {
      const next: Positions = new Map();
      for (const n of nodes) next.set(n.id, { x: n.x ?? 0, y: n.y ?? 0 });
      pos.current = next;
      paint();
    };
    sim.on('tick', sync).on('end', () => {
      sync();
      if (!fitted.current) {
        fitted.current = true;
        fit();
      }
    });
    return () => {
      sim.stop();
    };
  }, [data, paint, fit]);

  useEffect(() => {
    fitted.current = false;
  }, [centre, depth]);

  // ── Input ────────────────────────────────────────────────────────
  const localPt = (e: { clientX: number; clientY: number }) => {
    const r = container.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const pt = localPt(e);
    pointers.current.set(e.pointerId, pt);
    try {
      container.current?.setPointerCapture(e.pointerId);
    } catch {
      /* best-effort */
    }
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      gesture.current = { kind: 'pinch', start: viewRef.current, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      return;
    }
    gesture.current = { kind: 'pan', start: viewRef.current, sx: pt.x, sy: pt.y, moved: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const pt = localPt(e);
    pointers.current.set(e.pointerId, pt);
    const g = gesture.current;
    if (g?.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const z = zoomAt(g.start, g.mx, g.my, g.start.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / g.dist));
      setView({ ...z, x: z.x + ((a.x + b.x) / 2 - g.mx), y: z.y + ((a.y + b.y) / 2 - g.my) });
    } else if (g?.kind === 'pan') {
      const dx = pt.x - g.sx;
      const dy = pt.y - g.sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) g.moved = true;
      if (g.moved) setView({ ...g.start, x: g.start.x + dx, y: g.start.y + dy });
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const pt = localPt(e);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === 'pinch') {
      const rest = [...pointers.current.values()][0];
      gesture.current = rest ? { kind: 'pan', start: viewRef.current, sx: rest.x, sy: rest.y, moved: true } : null;
      return;
    }
    gesture.current = null;
    if (g?.kind !== 'pan' || g.moved || e.type === 'pointercancel') return;
    const hit = hitTest(pos.current, data.nodes, viewRef.current, pt.x, pt.y);
    const now = performance.now();
    if (hit && lastTap.current?.id === hit && now - lastTap.current.t < 350) {
      lastTap.current = null;
      if (!hit.startsWith('tag:')) p.onOpenNote(hit);
      return;
    }
    lastTap.current = hit ? { id: hit, t: now } : null;
    setSelected(hit);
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

  const toggle = (key: 'links' | 'embeds' | 'relations' | 'tags' | 'orphans', label: string) => (
    <button type="button" className="tool" aria-pressed={filter[key]} onClick={() => setFilter((f) => ({ ...f, [key]: !f[key] }))}>
      {label}
    </button>
  );

  const emptyReason = !p.index.paths.length
    ? 'Your vault has no notes yet.'
    : filter.search.trim()
      ? 'No note titles match the search.'
      : 'Nothing matches the current filters.';

  return (
    <div className="canvas-wrap graph-wrap">
      <div className="canvas-toolbar" role="toolbar" aria-label="Graph tools">
        {toggle('links', 'Links')}
        {toggle('embeds', 'Embeds')}
        {toggle('relations', 'Relationships')}
        {toggle('tags', 'Tags')}
        {toggle('orphans', 'Unlinked notes')}
        <span className="tool-sep" />
        <input
          className="tool graph-search"
          type="search"
          placeholder="Filter by title"
          aria-label="Filter graph by title"
          value={filter.search}
          onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))}
        />
        <span className="tool-sep" />
        <button
          type="button"
          className="tool"
          aria-pressed={local}
          disabled={!p.current}
          title={p.current ? `Show only notes near “${noteTitle(p.current)}”` : 'Open a note first'}
          onClick={() => setLocal((l) => !l)}
        >
          Local
        </button>
        {local && (
          <>
            <button type="button" className="tool" aria-pressed={depth === 1} onClick={() => setDepth(1)} aria-label="1 step">
              1 step
            </button>
            <button type="button" className="tool" aria-pressed={depth === 2} onClick={() => setDepth(2)} aria-label="2 steps">
              2 steps
            </button>
          </>
        )}
        <button type="button" className="tool" onClick={fit}>
          Fit
        </button>
        {selectedNode?.kind === 'note' && (
          <button type="button" className="tool" onClick={() => p.onOpenNote(selectedNode.id)}>
            Open note
          </button>
        )}
        <span className="tool-status" data-testid="graph-status" role="status">
          {noteCount} {noteCount === 1 ? 'note' : 'notes'}
          {tagCount ? ` · ${tagCount} ${tagCount === 1 ? 'tag' : 'tags'}` : ''} · {data.edges.length} {data.edges.length === 1 ? 'connection' : 'connections'}
        </span>
      </div>
      {relationNames.length > 0 && filter.relations && (
        <div className="graph-legend" aria-label="Relationship colours">
          {relationNames.map((n) => (
            <span key={n} className="legend-item">
              <span className="legend-swatch" style={{ background: palette ? relationColor(n, relationNames, palette) : undefined }} />
              {n}
            </span>
          ))}
        </div>
      )}
      <div
        ref={container}
        className="canvas graph"
        role="application"
        aria-label="Graph"
        aria-describedby="graph-help"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => {
          const pt = localPt(e);
          const hit = hitTest(pos.current, data.nodes, viewRef.current, pt.x, pt.y);
          if (hit && !hit.startsWith('tag:')) p.onOpenNote(hit);
        }}
      >
        <canvas ref={canvasRef} data-testid="graph-canvas" />
        {data.nodes.length === 0 && (
          <div className="canvas-empty">
            <p>No notes to show.</p>
            <p className="muted small">{emptyReason}</p>
          </div>
        )}
      </div>
      <p id="graph-help" className="sr-only">
        Tap a dot to select a note, tap it twice to open it. Or use the list of notes below.
      </p>
      <ul className="sr-only-focusable graph-list" aria-label="Graph notes">
        {data.nodes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              aria-pressed={selected === n.id}
              onFocus={() => setSelected(n.id)}
              onClick={() => setSelected(n.id)}
              onDoubleClick={() => n.kind === 'note' && p.onOpenNote(n.id)}
            >
              {n.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
