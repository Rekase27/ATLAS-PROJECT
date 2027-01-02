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
  /**
   * Speed-ups, safe to lose: the git blob id of each local file with the size and time it had when it was read,
   * so unchanged files are not read again; and the repository as it was after the last sync (its commit, and where
   * its files differ from `base`), so an unchanged repository is not listed again.
   */
  localCache?: Record<string, { size: number; modified: number; sha: string }>;
  remoteCache?: { commitSha: string; differs: Record<string, string | null> };
}

/** A file changed this close to when it was last read is read again: some file systems keep times only to the second. */
const SETTLE_MS = 2000;

export type SyncProgress={phase:"scanning"|"comparing"|"committing";pendingUploads:number;received:number;conflicts:number};

export interface SyncResult {
  deferred?: string[];
  uploaded: string[];
  downloaded: string[];
  deletedRemote: string[];
  trashedLocal: string[];
  conflicts: string[];
  /** Local paths that changed: the tree, index and open note need refreshing. */
  localChanged: string[];
  /** How many local files had to be read (the rest were known unchanged). */
  readLocal?: number;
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

export async function syncOnce(vault: Vault, remote: Remote, state: SyncState, now = new Date(), onProgress?: (progress:SyncProgress)=>void): Promise<{ result: SyncResult; state: SyncState }> {
  const result: SyncResult = { uploaded: [], downloaded: [], deletedRemote: [], trashedLocal: [], conflicts: [], localChanged: [] };
  const base = { ...state.base };
  onProgress?.({phase:"scanning",pendingUploads:0,received:0,conflicts:0});

  // 1. Local side. A file whose size and time match the last read keeps its blob id without being read; the content
  // is read only when it is needed (to upload it, or for the hash Vault.save checks), and then checked against that id.
  const localPaths = [...(await vault.listNotes()), ...(await vault.listCanvases()), ...(await vault.listImages())];
  type Local = { sha: string; size: number; modified: number; snap?: { content: Data; hash: string } };
  const local = new Map<string, Local>();
  const oldCache = state.localCache ?? {};
  const readNow = Date.now();
  const readFile = async (p: string): Promise<{ content: Data; hash: string; sha: string }> => {
    if (isImagePath(p)) {
      const bytes = await vault.readImage(p);
      return { content: bytes, hash: '', sha: await gitBlobShaBytes(bytes) };
    }
    const snap = isCanvasPath(p) ? await vault.readCanvas(p) : await vault.read(p);
    return { content: snap.content, hash: snap.hash, sha: await gitBlobSha(snap.content) };
  };
  let next = 0;
  let readCount = 0;
  await Promise.all(
    Array.from({ length: Math.min(16, localPaths.length) }, async () => {
      while (next < localPaths.length) {
        const p = localPaths[next++]!;
        const st = await vault.storage.stat(p).catch(() => ({ size: -1, modified: 0 }));
        const c = oldCache[p];
        if (c && st.modified > 0 && c.size === st.size && c.modified === st.modified && st.modified < readNow - SETTLE_MS) {
          local.set(p, { sha: c.sha, size: st.size, modified: st.modified });
          continue;
        }
        const f = await readFile(p);
        readCount++;
        local.set(p, { sha: f.sha, size: st.size, modified: st.modified, snap: { content: f.content, hash: f.hash } });
      }
    }),
  );
  /** The file's content as it was when its blob id was taken, or null if it has changed since (it waits for the next sync). */
  const contentOf = async (p: string): Promise<{ content: Data; hash: string } | null> => {
    const e = local.get(p)!;
    if (!e.snap) {
      const f = await readFile(p);
      if (f.sha !== e.sha) return null;
      e.snap = { content: f.content, hash: f.hash };
    }
    return e.snap;
  };

  // 2. Remote side. If the branch is where the last sync left it, its files are known without listing them.
  const head = await remote.head();
  const remoteFiles = new Map<string, RemoteFile>();
  const rc = state.remoteCache;
  if (head && rc && rc.commitSha === head.commitSha) {
    for (const [p, sha] of Object.entries(state.base)) if (!(p in rc.differs)) remoteFiles.set(p, { path: p, sha });
    for (const [p, sha] of Object.entries(rc.differs)) if (sha) remoteFiles.set(p, { path: p, sha });
  } else if (head) {
    for (const f of await remote.files(head.treeSha)) if (isSyncedPath(f.path)) remoteFiles.set(f.path, f);
  }

  // 3. Decide per path.
  const uploads: Change[] = [];
  const uploadSha = new Map<string, string | null>();
  const upload = (path: string, content: Data | null, sha: string | null) => {
    uploads.push(content instanceof Uint8Array ? { path, content: null, bytes: content } : { path, content });
    uploadSha.set(path, sha);
  };
  const fetchRemote = (path: string, sha: string): Promise<Data> => (isImagePath(path) ? remote.readBytes(sha) : remote.read(sha));
  const writeLocal = async (path: string, content: Data) => {
    const known = local.has(path);
    const existing = known ? await contentOf(path) : undefined;
    if (known && !existing) return false; // changed here while syncing: left for the next sync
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

  onProgress?.({phase:"comparing",pendingUploads:0,received:0,conflicts:0});
  const paths = new Set([...local.keys(), ...remoteFiles.keys(), ...Object.keys(base)]);
  let compared=0;
  for (const path of [...paths].sort()) {
    if(++compared%25===0)onProgress?.({phase:"comparing",pendingUploads:uploads.length,received:result.downloaded.length,conflicts:result.conflicts.length});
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
        if (!(await vault.trashIfUnchanged(path, async () => (await readFile(path)).sha === l))) { (result.deferred??=[]).push(path); continue; }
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
        const mine = await contentOf(path);
        if (!mine) continue;
        upload(path, mine.content, l);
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
      const mine = await contentOf(path);
      if (!mine) continue;
      upload(path, mine.content, l);
      result.uploaded.push(path);
    } else {
      // Edited on both sides: keep both.
      const mine = await contentOf(path);
      if (!mine) continue;
      const theirs = await fetchRemote(path, r);
      const copy = await vault.availablePath(path, `from GitHub ${stamp(now)}`);
      if (theirs instanceof Uint8Array) await vault.createImage(copy, theirs);
      else if (isCanvasPath(path)) await vault.createCanvas(copy, theirs);
      else await vault.create(copy, theirs);
      result.conflicts.push(copy);
      result.localChanged.push(copy);
      const copySha = theirs instanceof Uint8Array ? await gitBlobShaBytes(theirs) : await gitBlobSha(theirs);
      upload(copy, theirs, copySha);
      upload(path, mine.content, l);
      result.uploaded.push(path, copy);
    }
  }

  // 4. Upload in batches; the branch moves only after each batch commits, so base is updated batch by batch.
  const remoteAfter = new Map([...remoteFiles].map(([p, f]) => [p, f.sha]));
  let parent = head;
  for (let i = 0; i < uploads.length; i += BATCH) {
    const batch = uploads.slice(i, i + BATCH);
    const n = uploads.length;
    const msg = n === 1 ? `ATLAS: ${batch[0]!.content === null && !batch[0]!.bytes ? 'delete' : 'update'} ${batch[0]!.path}` : `ATLAS: sync ${n} files${n > BATCH ? ` (part ${i / BATCH + 1})` : ''}`;
    onProgress?.({phase:"committing",pendingUploads:uploads.length-i,received:result.downloaded.length,conflicts:result.conflicts.length});
    parent = await remote.commit(parent, batch, msg);
    for (const c of batch) {
      const sha = uploadSha.get(c.path) ?? null;
      if (sha) {
        base[c.path] = sha;
        remoteAfter.set(c.path, sha);
      } else {
        delete base[c.path];
        remoteAfter.delete(c.path);
      }
    }
  }

  // 5. Remember what was learned, for the next sync.
  const localCache: NonNullable<SyncState['localCache']> = {};
  for (const [p, e] of local) if (e.modified > 0 && e.size >= 0) localCache[p] = { size: e.size, modified: e.modified, sha: e.sha };
  // Files written here during this sync are read again next time (their size and time changed anyway).
  for (const p of result.localChanged) delete localCache[p];
  const differs: Record<string, string | null> = {};
  for (const [p, sha] of remoteAfter) if (base[p] !== sha) differs[p] = sha;
  for (const p of Object.keys(base)) if (!remoteAfter.has(p)) differs[p] = null;
  const remoteCache = parent ? { commitSha: parent.commitSha, differs } : undefined;
  result.readLocal = readCount;

  return { result, state: { base, lastSync: now.toISOString(), localCache, ...(remoteCache ? { remoteCache } : {}) } };
}
