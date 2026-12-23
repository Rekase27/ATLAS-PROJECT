import { extname, isReserved, normalizePath } from '../storage/paths';

/** Image types ATLAS stores and shows. SVG is safe here: images shown with <img> never run scripts. */
export const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.svg': 'image/svg+xml',
};

/** Where new images go. */
export const ATTACHMENTS_DIR = 'Attachments';

/** Largest image ATLAS stores (GitHub sync and backups carry each file whole). */
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export function isImagePath(path: string): boolean {
  try {
    const p = normalizePath(path);
    return !isReserved(p) && extname(p).toLowerCase() in IMAGE_TYPES;
  } catch {
    return false;
  }
}

export function imageType(path: string): string {
  return IMAGE_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

const EXT_FOR_TYPE: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/heic': '.heic',
  'image/svg+xml': '.svg',
};

/**
 * A safe file name for a new image: the original name when it has one (photos from the iPad arrive as
 * "IMG_1234.jpeg"), otherwise "Pasted image <date time>". Spaces become hyphens so the Markdown link needs no escaping.
 */
export function imageFileName(original: string, type: string, now: Date): string {
  const z = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${z(now.getMonth() + 1)}-${z(now.getDate())}-${z(now.getHours())}${z(now.getMinutes())}${z(now.getSeconds())}`;
  let name = original.normalize('NFC').split(/[\\/]/).pop() ?? '';
  let ext = extname(`x/${name || 'x'}`).toLowerCase();
  if (!(ext in IMAGE_TYPES)) {
    ext = EXT_FOR_TYPE[type] ?? '';
    if (!ext) throw new Error('This file is not an image ATLAS can show (PNG, JPEG, GIF, WebP, AVIF, HEIC or SVG).');
    name = '';
  }
  let base = name ? name.slice(0, name.length - extname(`x/${name}`).length) : '';
  // Generic names from the clipboard or camera say nothing; give them a date instead.
  if (!base || /^(image|pasted image|untitled)$/i.test(base)) base = `Pasted-image-${stamp}`;
  base = base.replace(/[\s()[\]<>{}#%^|\\:*?"]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|-+$/g, '') || `image-${stamp}`;
  return `${base.slice(0, 120)}${ext}`;
}

/** The Markdown that shows an image stored at a vault path: a root-relative link, which GitHub also shows. */
export function imageMarkdown(path: string, alt = ''): string {
  const url = `/${normalizePath(path).split('/').map(encodeURIComponent).join('/')}`;
  return `![${alt.replace(/[[\]\\]/g, '')}](${url})`;
}

/**
 * The vault path an image reference in a note points at, or null when it is not in the vault:
 *  - `/Attachments/x.png` → from the vault root (what ATLAS writes),
 *  - `x.png` or `../x.png` → relative to the note's folder (how other editors often write it),
 *  - an embed `![[x.png]]` → `byName` finds the file by name, like a [[link]].
 */
export function resolveImageRef(ref: string, notePath: string, byName?: (name: string) => string | null): string | null {
  let raw = ref.trim();
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null;
  raw = raw.split(/[?#]/)[0]!;
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* keep as written */
  }
  let parts: string[];
  if (raw.startsWith('/')) parts = raw.slice(1).split('/');
  else {
    if (byName && !raw.includes('/')) {
      const found = byName(raw);
      if (found) return found;
    }
    const dir = notePath.split('/').slice(0, -1);
    parts = [...dir, ...raw.split('/')];
  }
  const out: string[] = [];
  for (const p of parts) {
    if (p === '' || p === '.') continue;
    if (p === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(p);
  }
  const path = out.join('/');
  return path && isImagePath(path) ? path : null;
}
