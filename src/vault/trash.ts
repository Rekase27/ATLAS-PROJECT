import { TRASH_DIR, normalizePath } from '../storage/paths';

export interface TrashItem {
  trashPath: string;
  original: string;
  trashedAt: Date;
  kind: 'note' | 'canvas' | 'image';
  size: number;
}

const STAMP = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})$/;

/** Parses `.trash/YYYY-MM-DD_HHMMSS/<original path>`; null for anything else. */
export function parseTrashPath(p: string): { stamp: string; trashedAt: Date; original: string } | null {
  let norm: string;
  try {
    norm = normalizePath(p);
  } catch {
    return null;
  }
  const parts = norm.split('/');
  if (parts.length < 3 || parts[0] !== TRASH_DIR) return null;
  const stamp = parts[1]!;
  const m = STAMP.exec(stamp);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  return { stamp, trashedAt: new Date(y, mo - 1, d, h, mi, s), original: parts.slice(2).join('/') };
}
