import { CANVAS_DIR, type Vault } from '../vault/vault';
import { isReserved, normalizePath } from '../storage/paths';
import { isImagePath } from '../notes/attachments';
import type { Change, Remote, RemoteFile } from './github';

/**
 * Two-way sync between the vault (notes and canvases) and a Git repository, three-way per file against the
 * version both sides agreed on at the last sync ("base"):
 *
 *   local = base, remote changed   → take the remote version (or move the note to the Trash if it was deleted there)
 *   remote = base, local changed   → upload (or delete it remotely if it was deleted here)
 *   both changed to different text → keep yours, save theirs beside it as "Name (from GitHub …)", upload both
 *   deleted on one side, edited on the other → the edit wins, so nothing is lost
 *
 * Nothing is ever overwritten silently: local writes go through Vault.save with the hash read at the start of the
 * sync, so an edit made during the sync becomes a conflict copy instead of being lost.
 */

export interface SyncState {
  /** Git blob SHA per path, as last agreed by both sides. */
  base: Record<string, string>;
  lastSync?: string;
}

export interface SyncResult {
  uploaded: string[];
  downloaded: string[];
  deletedRemote: string[];
  trashedLocal: string[];
  conflicts: string[];
  /** Local paths that changed: the tree, index and open note need refreshing. */
  localChanged: string[];
}

const encoder = new TextEncoder();

/** Git's blob id: SHA-1 of "blob <byte length>\0" followed by the bytes. Equal ids mean equal content. */
export async function gitBlobSha(text: string): Promise<string> {
  return gitBlobShaBytes(encoder.encode(text));
}

export async function gitBlobShaBytes(body: Uint8Array): Promise<string> {
  const header = encoder.encode(`blob ${body.length}\0`);
  const all = new Uint8Array(header.length + body.length);
  all.set(header);
  all.set(body, header.length);
  const digest = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const isCanvasPath = (p: string) => p.startsWith(`${CANVAS_DIR}/`) && p.toLowerCase().endsWith('.canvas');

/** File contents: text for notes and canvases, bytes for images. */
type Data = string | Uint8Array;

/** Files that take part in sync: notes and images outside .atlas/.trash, and canvases. Everything else is left alone. */
export function isSyncedPath(path: string): boolean {
  let p: string;
  try {
    p = normalizePath(path);
  } catch {
    return false;
  }
  if (p !== path) return false;
  if (isCanvasPath(p)) return true;
  if (isImagePath(p)) return true;
  return p.toLowerCase().endsWith('.md') && !isReserved(p);
}

function stamp(d: Date): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

/** Changes per commit: keeps each request a sensible size on a first upload of a big vault. */
const BATCH = 300;

export async function syncOnce(vault: Vault, remote: Remote, state: SyncState, now = new Date()): Promise<{ result: SyncResult; state: SyncState }> {
  const result: SyncResult = { uploaded: [], downloaded: [], deletedRemote: [], trashedLocal: [], conflicts: [], localChanged: [] };
  const base = { ...state.base };

  // 1. Local side: every note and canvas with the hash Vault.save needs and its git blob id.
  const localPaths = [...(await vault.listNotes()), ...(await vault.listCanvases()), ...(await vault.listImages())];
  const local = new Map<string, { content: Data; hash: string; sha: string }>();
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(16, localPaths.length) }, async () => {
      while (next < localPaths.length) {
        const p = localPaths[next++]!;
        if (isImagePath(p)) {
          const bytes = await vault.readImage(p);
          local.set(p, { content: bytes, hash: '', sha: await gitBlobShaBytes(bytes) });
          continue;
        }
        const snap = isCanvasPath(p) ? await vault.readCanvas(p) : await vault.read(p);
        local.set(p, { content: snap.content, hash: snap.hash, sha: await gitBlobSha(snap.content) });
      }
    }),
  );

  // 2. Remote side.
  const head = await remote.head();
  const remoteFiles = new Map<string, RemoteFile>();
  if (head) for (const f of await remote.files(head.treeSha)) if (isSyncedPath(f.path)) remoteFiles.set(f.path, f);

  // 3. Decide per path.
  const uploads: Change[] = [];
  const uploadSha = new Map<string, string | null>();
  const upload = (path: string, content: Data | null, sha: string | null) => {
    uploads.push(content instanceof Uint8Array ? { path, content: null, bytes: content } : { path, content });
    uploadSha.set(path, sha);
  };
  const fetchRemote = (path: string, sha: string): Promise<Data> => (isImagePath(path) ? remote.readBytes(sha) : remote.read(sha));
  const writeLocal = async (path: string, content: Data) => {
    const existing = local.get(path);
    if (content instanceof Uint8Array) {
      // Images: no hash check (they are not edited in ATLAS); a new one never replaces an existing file by surprise.
      if (existing) await vault.replaceImage(path, content);
      else await vault.createImage(path, content);
      result.localChanged.push(path);
      return true;
    }
    const canvas = isCanvasPath(path);
    if (!existing) {
      if (canvas) await vault.createCanvas(path, content);
      else await vault.create(path, content);
    } else {
      const saved = canvas ? await vault.saveCanvas(path, content, existing.hash) : await vault.save(path, content, existing.hash);
      if (saved.status === 'conflict') {
        // Edited here during the sync: the edit stays, and the remote text was written beside it by save().
        result.conflicts.push(saved.conflictPath);
        result.localChanged.push(saved.conflictPath);
        return false;
      }
    }
    result.localChanged.push(path);
    return true;
  };

  const paths = new Set([...local.keys(), ...remoteFiles.keys(), ...Object.keys(base)]);
  for (const path of [...paths].sort()) {
    const l = local.get(path)?.sha ?? null;
    const r = remoteFiles.get(path)?.sha ?? null;
    const b = base[path] ?? null;
    if (l === r) {
      if (l) base[path] = l;
      else delete base[path];
      continue;
    }
    if (l === b) {
      // Only the remote side changed.
      if (r === null) {
        if (isCanvasPath(path)) await vault.trashCanvas(path);
        else if (isImagePath(path)) await vault.trashImage(path);
        else await vault.trash(path);
        result.trashedLocal.push(path);
        result.localChanged.push(path);
        delete base[path];
      } else {
        if (await writeLocal(path, await fetchRemote(path, r))) {
          result.downloaded.push(path);
          base[path] = r;
        }
      }
      continue;
    }
    if (r === b) {
      // Only the local side changed.
      if (l === null) {
        upload(path, null, null);
        result.deletedRemote.push(path);
      } else {
        upload(path, local.get(path)!.content, l);
        result.uploaded.push(path);
      }
      continue;
    }
    // Both sides changed.
    if (l === null) {
      // Deleted here, edited there: bring the edit back.
      if (await writeLocal(path, await fetchRemote(path, r!))) {
        result.downloaded.push(path);
        base[path] = r!;
      }
    } else if (r === null) {
      // Edited here, deleted there: put it back there.
      upload(path, local.get(path)!.content, l);
      result.uploaded.push(path);
    } else {
      // Edited on both sides: keep both.
      const theirs = await fetchRemote(path, r);
      const copy = await vault.availablePath(path, `from GitHub ${stamp(now)}`);
      if (theirs instanceof Uint8Array) await vault.createImage(copy, theirs);
      else if (isCanvasPath(path)) await vault.createCanvas(copy, theirs);
      else await vault.create(copy, theirs);
      result.conflicts.push(copy);
      result.localChanged.push(copy);
      const copySha = theirs instanceof Uint8Array ? await gitBlobShaBytes(theirs) : await gitBlobSha(theirs);
      upload(copy, theirs, copySha);
      upload(path, local.get(path)!.content, l);
      result.uploaded.push(path, copy);
    }
  }

  // 4. Upload in batches; the branch moves only after each batch commits, so base is updated batch by batch.
  let parent = head;
  for (let i = 0; i < uploads.length; i += BATCH) {
    const batch = uploads.slice(i, i + BATCH);
    const n = uploads.length;
    const msg = n === 1 ? `ATLAS: ${batch[0]!.content === null && !batch[0]!.bytes ? 'delete' : 'update'} ${batch[0]!.path}` : `ATLAS: sync ${n} files${n > BATCH ? ` (part ${i / BATCH + 1})` : ''}`;
    parent = await remote.commit(parent, batch, msg);
    for (const c of batch) {
      const sha = uploadSha.get(c.path) ?? null;
      if (sha) base[c.path] = sha;
      else delete base[c.path];
    }
  }

  return { result, state: { base, lastSync: now.toISOString() } };
}
