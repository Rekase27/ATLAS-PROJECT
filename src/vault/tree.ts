import { isReserved } from '../storage/paths';
import type { FileEntry } from '../storage/types';

export interface TreeNode {
  name: string;
  path: string;
  kind: 'folder' | 'note';
  children: TreeNode[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Builds a sorted folder tree (folders first) of Markdown notes, hiding ATLAS-reserved folders. */
export function buildTree(entries: FileEntry[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', kind: 'folder', children: [] };
  const folders = new Map<string, TreeNode>([['', root]]);

  const folderFor = (path: string): TreeNode => {
    const existing = folders.get(path);
    if (existing) return existing;
    const i = path.lastIndexOf('/');
    const parent = folderFor(i < 0 ? '' : path.slice(0, i));
    const node: TreeNode = { name: path.slice(i + 1), path, kind: 'folder', children: [] };
    parent.children.push(node);
    folders.set(path, node);
    return node;
  };

  for (const e of entries) {
    if (isReserved(e.path)) continue;
    if (e.kind === 'directory') {
      folderFor(e.path);
    } else if (e.path.toLowerCase().endsWith('.md')) {
      const i = e.path.lastIndexOf('/');
      folderFor(i < 0 ? '' : e.path.slice(0, i)).children.push({
        name: e.path.slice(i + 1),
        path: e.path,
        kind: 'note',
        children: [],
      });
    }
  }

  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : collator.compare(a.name, b.name)));
    nodes.forEach((n) => sort(n.children));
  };
  sort(root.children);
  return root.children;
}

/** Display title for a note path: file name without .md */
export function noteTitle(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.toLowerCase().endsWith('.md') ? name.slice(0, -3) : name;
}

/** Turns user input like "Projects/My idea" into a valid note path "Projects/My idea.md". */
export function toNotePath(input: string): string {
  const trimmed = input.trim().replace(/^\/+/, '');
  return trimmed.toLowerCase().endsWith('.md') ? trimmed : `${trimmed}.md`;
}
