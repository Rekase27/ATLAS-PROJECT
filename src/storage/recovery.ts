import { sha256Bytes } from './hash';
import { normalizePath, isReserved } from './paths';
import type { StorageAdapter } from './types';
import { isImagePath } from '../notes/attachments';

export const RECOVERY_DIR = '.atlas/write-recovery';
export interface RecoveryEntry { id: string; path: string; bytes: number; hash: string }
export async function listRecovery(storage: StorageAdapter): Promise<RecoveryEntry[]> {
  const found: RecoveryEntry[] = [];
  for (const e of await storage.list(RECOVERY_DIR)) {
    if(e.kind!=='file' || !e.path.endsWith('/ready.json')) continue;
    try {
      const m=JSON.parse(await storage.readText(e.path)) as {path:string;hash:string};
      const path=normalizePath(m.path);
      if(path!==m.path || (isReserved(path) && !path.startsWith('.atlas/canvas/')) ||
        (!/\.(md|canvas)$/i.test(path) && !isImagePath(path))) continue;
      const id=e.path.slice(0,-'/ready.json'.length);
      const bytes=await storage.readBytes(id+'/previous.bin');
      if(await sha256Bytes(bytes)!==m.hash) continue;
      found.push({id,path,bytes:bytes.length,hash:m.hash});
    } catch { /* invalid/incomplete backup cannot be trusted */ }
  }
  return found;
}
