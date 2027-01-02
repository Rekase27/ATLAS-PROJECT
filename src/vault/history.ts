import { sha256 } from '../storage/hash';
import type { StorageAdapter } from '../storage/types';

export const HISTORY_DIR = '.atlas/history';
export const HISTORY_INTERVAL = 5 * 60_000;
const MAX_VERSIONS = 12;
const MAX_BYTES = 512 * 1024;
export interface NoteVersion { id: string; path: string; at: number; content: string; hash: string }

async function directory(path: string) { return HISTORY_DIR + '/' + await sha256(path); }

export async function listVersions(storage: StorageAdapter, path: string): Promise<NoteVersion[]> {
  const dir = await directory(path);
  const entries = await storage.list(dir);
  const out: NoteVersion[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.path.endsWith('.json')) continue;
    try {
      const v = JSON.parse(await storage.readText(entry.path)) as NoteVersion;
      if (v.path === path && typeof v.content === 'string' && Number.isFinite(v.at) && v.id === entry.path && v.hash === await sha256(v.content)) out.push(v);
    } catch { /* torn or invalid history never replaces current data */ }
  }
  return out.sort((a,b)=>b.at-a.at || b.id.localeCompare(a.id));
}

/** Local, bounded snapshots. Write the previous content before a normal overwrite. */
export async function rememberVersion(storage: StorageAdapter, path: string, content: string, hash: string, now: number): Promise<void> {
  if (!content || new TextEncoder().encode(content).length > MAX_BYTES) return;
  const estimate = await globalThis.navigator?.storage?.estimate?.().catch(()=>undefined);
  if (estimate?.quota && (estimate.usage ?? 0) / estimate.quota >= 0.8) return;
  const versions = await listVersions(storage,path);
  if (versions[0] && (versions[0].hash===hash || now-versions[0].at<HISTORY_INTERVAL)) return;
  const dir=await directory(path);
  const id=dir+'/'+now+'-'+crypto.randomUUID()+'.json';
  const value:NoteVersion={id,path,at:now,content,hash};
  try {
    await storage.writeText(id,JSON.stringify(value));
    const verified=JSON.parse(await storage.readText(id)) as NoteVersion;
    if(verified.hash!==hash || verified.content!==content) throw Error('History verification failed');
  } catch(e) {
    await storage.removeFile(id).catch(()=>undefined);
    throw e;
  }
  for(const old of versions.slice(MAX_VERSIONS-1)) await storage.removeFile(old.id).catch(()=>undefined);
}
