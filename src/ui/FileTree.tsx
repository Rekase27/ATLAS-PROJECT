import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { noteTitle, type TreeNode } from '../vault/tree';
import { Icon } from './Icon';

interface Props {
  nodes: TreeNode[];
  selected: string | null;
  onSelect: (path: string) => void;
  /** Opens the actions for a folder (new note or folder inside, rename, move to Trash). */
  onFolderActions?: ((path: string) => void) | undefined;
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
export function FileTree({ nodes, selected, onSelect, onFolderActions }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => visibleRows(nodes, collapsed), [nodes, collapsed]);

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

  return (
    <ul className="tree" role="tree" aria-label="Notes" ref={listRef} onKeyDown={onKeyDown}>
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
        />
      ))}
    </ul>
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
}: {
  node: TreeNode;
  depth: number;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  tabStop: string | null;
  onFocusRow: (path: string) => void;
} & Omit<Props, 'nodes'>) {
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
      <li role="treeitem" aria-expanded={open} aria-selected={false} className="tree-folder">
        <button type="button" className="tree-row" style={pad} onClick={() => onToggle(node.path)} {...rowProps}>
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
        className={isSel ? 'tree-row selected' : 'tree-row'}
        style={pad}
        onClick={() => onSelect(node.path)}
        aria-current={isSel ? 'page' : undefined}
        {...rowProps}
      >
        <span className="chev" />
        <Icon name="note" size={18} />
        <span className="tree-label">{noteTitle(node.path)}</span>
      </button>
    </li>
  );
}
