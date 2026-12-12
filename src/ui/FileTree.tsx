import { useState } from 'react';
import { noteTitle, type TreeNode } from '../vault/tree';
import { Icon } from './Icon';

interface Props {
  nodes: TreeNode[];
  selected: string | null;
  onSelect: (path: string) => void;
}

export function FileTree({ nodes, selected, onSelect }: Props) {
  return (
    <ul className="tree" role="tree" aria-label="Notes">
      {nodes.map((n) => (
        <TreeItem key={n.path} node={n} depth={0} selected={selected} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function TreeItem({ node, depth, selected, onSelect }: { node: TreeNode; depth: number } & Omit<Props, 'nodes'>) {
  const [open, setOpen] = useState(true);
  const pad = { paddingLeft: `${8 + depth * 16}px` };
  if (node.kind === 'folder') {
    return (
      <li role="treeitem" aria-expanded={open} aria-selected={false}>
        <button type="button" className="tree-row" style={pad} onClick={() => setOpen(!open)}>
          <span className={open ? 'chev open' : 'chev'}>
            <Icon name="chevron" size={14} />
          </span>
          <Icon name="folder" size={18} />
          <span className="tree-label">{node.name}</span>
        </button>
        {open && node.children.length > 0 && (
          <ul role="group">
            {node.children.map((c) => (
              <TreeItem key={c.path} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} />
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
      >
        <span className="chev" />
        <Icon name="note" size={18} />
        <span className="tree-label">{noteTitle(node.path)}</span>
      </button>
    </li>
  );
}
