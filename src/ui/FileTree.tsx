import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { noteTitle, type TreeNode } from '../vault/tree';
import { Icon } from './Icon';

interface Props {
  nodes: TreeNode[];
  selected: string | null;
  onSelect: (path: string) => void;
  /** Opens the actions for a folder (new note or folder inside, rename, move to Trash). */
  onFolderActions?: ((path: string) => void) | undefined;
  /** Moves a note or folder into `toFolder` ('' is the top of the vault), after drag and drop. */
  onMove?: ((from: string, kind: 'note' | 'folder', toFolder: string) => void) | undefined;
}

/** Where a dragged row would land: a folder path, '' for the top of the vault, or null for nowhere. */
export function dropFolder(target: { path: string; kind: 'note' | 'folder'; parent: string | null } | 'root' | null): string | null {
  if (target === null) return null;
  if (target === 'root') return '';
  return target.kind === 'folder' ? target.path : (target.parent ?? '');
}

/** Whether moving `from` into `toFolder` would change anything and is allowed (a folder cannot go inside itself). */
export function canDrop(from: { path: string; kind: 'note' | 'folder' }, toFolder: string | null): boolean {
  if (toFolder === null) return false;
  const parent = from.path.includes('/') ? from.path.slice(0, from.path.lastIndexOf('/')) : '';
  if (toFolder === parent) return false;
  if (from.kind === 'folder' && (toFolder === from.path || toFolder.startsWith(`${from.path}/`))) return false;
  return true;
}

interface Drag {
  path: string;
  kind: 'note' | 'folder';
  pointerId: number;
  x: number;
  y: number;
  active: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Hold this long on a row with a finger or Pencil to pick it up (a mouse picks it up by moving). */
const HOLD_MS = 450;
/** Hovering this long over a closed folder opens it. */
const SPRING_MS = 700;

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let e = el?.parentElement ?? null; e; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e;
  }
  return null;
}

interface Row {
  node: TreeNode;
  parent: string | null;
}

/** Rows a person can currently see, top to bottom (children of closed folders left out). */
function visibleRows(nodes: TreeNode[], collapsed: Set<string>, parent: string | null = null, out: Row[] = []): Row[] {
  for (const n of nodes) {
    out.push({ node: n, parent });
    if (n.kind === 'folder' && !collapsed.has(n.path)) visibleRows(n.children, collapsed, n.path, out);
  }
  return out;
}

/**
 * File tree following the WAI-ARIA tree pattern: one Tab stop (roving tabindex),
 * ↑/↓ between visible rows, → opens a folder or enters it, ← closes it or goes to the parent,
 * Home/End, Enter/Space activates. Tap and click work as before.
 */
export function FileTree({ nodes, selected, onSelect, onFolderActions, onMove }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => { try { const v=JSON.parse(localStorage.getItem("atlas:collapsed-folders")??"[]");return new Set(Array.isArray(v)?v.filter(x=>typeof x==="string"):[]); }catch{return new Set();} });
  useEffect(()=>{try{localStorage.setItem("atlas:collapsed-folders",JSON.stringify([...collapsed].slice(0,2000)));}catch{/* optional */}},[collapsed]);
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => visibleRows(nodes, collapsed), [nodes, collapsed]);

  // ── Drag and drop ────────────────────────────────────────────────
  const drag = useRef<Drag | null>(null);
  const justDragged = useRef(false);
  const spring = useRef<{ path: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [dragging, setDragging] = useState<{ path: string; kind: 'note' | 'folder'; x: number; y: number } | null>(null);
  const [over, setOver] = useState<string | null>(null); // folder path or '' (top of the vault)
  const rowAt = useMemo(() => new Map(rows.map((r) => [r.node.path, r])), [rows]);

  const targetAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const list = listRef.current;
    if (!el || !list) return null;
    const row = el.closest<HTMLElement>('[data-path]');
    if (row && list.contains(row)) {
      const r = rowAt.get(row.dataset.path!);
      return r ? { path: r.node.path, kind: r.node.kind, parent: r.parent } : null;
    }
    // Empty space in the list, or in the panel around it (marked data-drop-root), means the top of the vault.
    return list.contains(el) || el.closest('[data-drop-root]')?.contains(list) ? ('root' as const) : null;
  };

  const endDrag = (drop: boolean) => {
    const d = drag.current;
    drag.current = null;
    clearTimeout(d?.timer);
    if (spring.current) clearTimeout(spring.current.timer);
    spring.current = null;
    setDragging(null);
    setOver(null);
    if (!d?.active) return;
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 0);
    if (!drop || !onMove) return;
    const to = dropFolder(targetAt(d.x, d.y));
    if (canDrop(d, to)) onMove(d.path, d.kind, to!);
  };

  const activate = (d: Drag) => {
    d.active = true;
    setDragging({ path: d.path, kind: d.kind, x: d.x, y: d.y });
    navigator.vibrate?.(10);
  };

  const onRowPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, path: string, kind: 'note' | 'folder') => {
    if (!onMove || e.button !== 0) return;
    const d: Drag = { path, kind, pointerId: e.pointerId, x: e.clientX, y: e.clientY, active: false, timer: undefined };
    if (e.pointerType !== 'mouse') d.timer = setTimeout(() => drag.current === d && activate(d), HOLD_MS);
    drag.current = d;
  };

  // Window-level listeners: the pointer leaves the row as soon as the drag starts.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const far = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6;
      if (!d.active) {
        if (!far) return;
        // A finger that moves before the hold is a scroll; a mouse that moves is a drag.
        if (e.pointerType !== 'mouse') return endDrag(false);
        activate(d);
      }
      d.x = e.clientX;
      d.y = e.clientY;
      setDragging({ path: d.path, kind: d.kind, x: d.x, y: d.y });
      const to = dropFolder(targetAt(d.x, d.y));
      setOver(canDrop(d, to) ? to : null);
      // Spring-loaded folders: hovering over a closed folder opens it.
      const t = targetAt(d.x, d.y);
      const hover = t && t !== 'root' && t.kind === 'folder' && collapsedRef.current.has(t.path) ? t.path : null;
      if (spring.current?.path !== hover) {
        if (spring.current) clearTimeout(spring.current.timer);
        spring.current = hover ? { path: hover, timer: setTimeout(() => setOpen(hover, true), SPRING_MS) } : null;
      }
      // Scroll the list when the pointer is near its top or bottom edge.
      const sc = scrollParent(listRef.current);
      if (sc) {
        const r = sc.getBoundingClientRect();
        if (d.y < r.top + 32) sc.scrollTop -= 12;
        else if (d.y > r.bottom - 32) sc.scrollTop += 12;
      }
    };
    const up = (e: PointerEvent) => drag.current?.pointerId === e.pointerId && endDrag(true);
    const cancel = (e: PointerEvent) => drag.current?.pointerId === e.pointerId && endDrag(false);
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && drag.current?.active && endDrag(false);
    // While dragging with a finger, the page must not scroll instead.
    const touchMove = (e: TouchEvent) => drag.current?.active && e.preventDefault();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('touchmove', touchMove, { passive: false });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('touchmove', touchMove);
    };
  });

  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  const visible = (p: string | null) => p !== null && rows.some((r) => r.node.path === p);
  const tabStop = visible(focusPath) ? focusPath : visible(selected) ? selected : (rows[0]?.node.path ?? null);

  const focusRow = (path: string) => {
    setFocusPath(path);
    // The row exists already (it is visible), so focus it now rather than after the next render.
    const el = listRef.current?.querySelector<HTMLButtonElement>(`[data-path="${CSS.escape(path)}"]`);
    el?.focus();
  };

  const setOpen = (path: string, open: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open) next.delete(path);
      else next.add(path);
      return next;
    });

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const current = (e.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path;
    if (!current) return;
    const i = rows.findIndex((r) => r.node.path === current);
    const row = rows[i];
    if (!row) return;
    const isFolder = row.node.kind === 'folder';
    const isOpen = isFolder && !collapsed.has(row.node.path);
    let handled = true;
    switch (e.key) {
      case 'ArrowDown':
        if (rows[i + 1]) focusRow(rows[i + 1]!.node.path);
        break;
      case 'ArrowUp':
        if (rows[i - 1]) focusRow(rows[i - 1]!.node.path);
        break;
      case 'Home':
        if (rows[0]) focusRow(rows[0].node.path);
        break;
      case 'End':
        if (rows.length) focusRow(rows[rows.length - 1]!.node.path);
        break;
      case 'ArrowRight':
        if (isFolder && !isOpen) setOpen(row.node.path, true);
        else if (isFolder && rows[i + 1]?.parent === row.node.path) focusRow(rows[i + 1]!.node.path);
        break;
      case 'ArrowLeft':
        if (isFolder && isOpen) setOpen(row.node.path, false);
        else if (row.parent) focusRow(row.parent);
        break;
      case 'ContextMenu':
      case 'F10':
        if (e.key === 'F10' && !e.shiftKey) handled = false;
        else if (isFolder && onFolderActions) onFolderActions(row.node.path);
        else handled = false;
        break;
      default:
        handled = false; // Enter and Space reach the button and click it natively
    }
    if (handled) e.preventDefault();
  };

  const dragProps = (path: string, kind: 'note' | 'folder') =>
    onMove
      ? {
          onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => onRowPointerDown(e, path, kind),
          onContextMenu: (e: { preventDefault: () => void }) => drag.current && e.preventDefault(),
        }
      : {};

  return (
    <>
    <div className="tree-options"><button className="btn small" type="button" onClick={()=>setCollapsed(new Set())}>Expand all</button><button className="btn small" type="button" onClick={()=>{const paths:string[]=[];const visit=(list:TreeNode[])=>{for(const n of list)if(n.kind==='folder'){paths.push(n.path);visit(n.children);}};visit(nodes);setCollapsed(new Set(paths));}}>Collapse all</button></div><ul className={over === '' ? 'tree drop-root' : 'tree'} role="tree" aria-label="Notes" ref={listRef} onKeyDown={onKeyDown} onClickCapture={(e) => justDragged.current && (e.preventDefault(), e.stopPropagation())}>
      {nodes.map((n) => (
        <TreeItem
          key={n.path}
          node={n}
          depth={0}
          selected={selected}
          onSelect={onSelect}
          onFolderActions={onFolderActions}
          collapsed={collapsed}
          onToggle={(p) => setOpen(p, collapsed.has(p))}
          tabStop={tabStop}
          onFocusRow={setFocusPath}
          dragProps={dragProps}
          dragging={dragging?.path ?? null}
          over={over}
        />
      ))}
    </ul>
    {dragging && (
      <div className="tree-drag-ghost" style={{ left: dragging.x + 12, top: dragging.y + 12 }} aria-hidden="true">
        <Icon name={dragging.kind === 'folder' ? 'folder' : 'note'} size={16} />
        <span>{dragging.kind === 'folder' ? dragging.path.slice(dragging.path.lastIndexOf('/') + 1) : noteTitle(dragging.path)}</span>
        <span className="muted small">{over === null ? '' : over === '' ? '→ top of the vault' : `→ ${over.slice(over.lastIndexOf('/') + 1)}`}</span>
      </div>
    )}
    {dragging && (
      <p className="sr-only" role="status">
        {over === null ? 'Not over a folder' : over === '' ? 'Drop to move to the top of the vault' : `Drop to move into ${over}`}
      </p>
    )}
    </>
  );
}

function TreeItem({
  node,
  depth,
  selected,
  onSelect,
  onFolderActions,
  collapsed,
  onToggle,
  tabStop,
  onFocusRow,
  dragProps,
  dragging,
  over,
}: {
  node: TreeNode;
  depth: number;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  tabStop: string | null;
  onFocusRow: (path: string) => void;
  dragProps: (path: string, kind: 'note' | 'folder') => object;
  dragging: string | null;
  over: string | null;
} & Omit<Props, 'nodes' | 'onMove'>) {
  const pad = { paddingLeft: `${8 + depth * 16}px` };
  const labelId = useId();
  const rowProps = {
    'data-path': node.path,
    tabIndex: node.path === tabStop ? 0 : -1,
    onFocus: () => onFocusRow(node.path),
  };
  if (node.kind === 'folder') {
    const open = !collapsed.has(node.path);
    return (
      <li role="treeitem" aria-expanded={open} aria-selected={false} className={over === node.path ? 'tree-folder drop-target' : 'tree-folder'}>
        <button type="button" className={dragging === node.path ? 'tree-row dragging' : 'tree-row'} style={pad} onClick={() => onToggle(node.path)} {...rowProps} {...dragProps(node.path, 'folder')}>
          <span className={open ? 'chev open' : 'chev'}>
            <Icon name="chevron" size={14} />
          </span>
          <Icon name="folder" size={18} />
          <span className="tree-label" id={labelId}>
            {node.name}
          </span>
        </button>
        {onFolderActions && (
          // Outside the row button (buttons cannot nest). Keyboard: ⇧F10 or the menu key on the row.
          <button type="button" className="tree-more" tabIndex={-1} aria-label="Folder actions" aria-describedby={labelId} title={`Actions for “${node.name}”`} onClick={() => onFolderActions(node.path)}>
            <Icon name="more" size={18} />
          </button>
        )}
        {open && node.children.length > 0 && (
          <ul role="group">
            {node.children.map((c) => (
              <TreeItem
                key={c.path}
                node={c}
                depth={depth + 1}
                selected={selected}
                onSelect={onSelect}
                onFolderActions={onFolderActions}
                collapsed={collapsed}
                onToggle={onToggle}
                tabStop={tabStop}
                onFocusRow={onFocusRow}
                dragProps={dragProps}
                dragging={dragging}
                over={over}
              />
            ))}
          </ul>
        )}
      </li>
    );
  }
  const isSel = node.path === selected;
  return (
    <li role="treeitem" aria-selected={isSel}>
      <button
        type="button"
        className={`tree-row${isSel ? ' selected' : ''}${dragging === node.path ? ' dragging' : ''}`}
        style={pad}
        onClick={() => onSelect(node.path)}
        aria-current={isSel ? 'page' : undefined}
        {...rowProps}
        {...dragProps(node.path, 'note')}
      >
        <span className="chev" />
        <Icon name="note" size={18} />
        <span className="tree-label">{noteTitle(node.path)}</span>
      </button>
    </li>
  );
}
