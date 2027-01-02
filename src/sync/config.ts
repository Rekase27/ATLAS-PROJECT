import { ATLAS_DIR } from '../storage/paths';
import type { Vault } from '../vault/vault';
import type { SyncState } from './sync';

/**
 * Sync settings live in the vault's reserved .atlas folder: they stay on this device, are never exported in a
 * backup zip and never uploaded (sync skips .atlas except canvases). The token is a fine-grained GitHub token the
 * owner limits to one repository.
 */
export interface SyncConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

const CONFIG = `${ATLAS_DIR}/sync.json`;
const STATE = `${ATLAS_DIR}/sync-state.json`;

async function readJson<T>(vault: Vault, path: string): Promise<T | null> {
  try {
    return JSON.parse(await vault.storage.readText(path)) as T;
  } catch {
    return null;
  }
}

export async function loadSyncConfig(vault: Vault): Promise<SyncConfig | null> {
  const c = await readJson<Partial<SyncConfig>>(vault, CONFIG);
  if (!c || typeof c.owner !== 'string' || typeof c.repo !== 'string' || typeof c.token !== 'string' || !c.token) return null;
  return { owner: c.owner, repo: c.repo, branch: typeof c.branch === 'string' && c.branch ? c.branch : 'main', token: c.token };
}

export async function saveSyncConfig(vault: Vault, config: SyncConfig): Promise<void> {
  await vault.storage.writeText(CONFIG, JSON.stringify(config));
}

/** Forgets the token and the sync history. The notes and the repository are not touched. */
export async function clearSyncConfig(vault: Vault): Promise<void> {
  for (const p of [CONFIG, STATE]) await vault.storage.removeFile(p).catch(() => undefined);
}

export async function loadSyncState(vault: Vault, config: SyncConfig): Promise<SyncState> {
  const s = await readJson<SyncState & { repo?: string }>(vault, STATE);
  // A state recorded for another repository or branch is meaningless here: start from scratch (no base).
  if (!s || s.repo !== `${config.owner}/${config.repo}@${config.branch}` || !s.base || typeof s.base !== 'object' || Array.isArray(s.base)) return { base: {} };
  return { base: s.base, ...(s.lastSync ? { lastSync: s.lastSync } : {}), ...(s.localCache && typeof s.localCache === "object" && !Array.isArray(s.localCache) ? { localCache: s.localCache } : {}), ...(s.remoteCache && typeof s.remoteCache.commitSha === "string" && s.remoteCache.differs && typeof s.remoteCache.differs === "object" ? { remoteCache: s.remoteCache } : {}) };
}

export async function saveSyncState(vault: Vault, config: SyncConfig, state: SyncState): Promise<void> {
  await vault.storage.writeText(STATE, JSON.stringify({ repo: `${config.owner}/${config.repo}@${config.branch}`, ...state }));
}

/** Accepts "owner/repo" or a github.com URL. */
export function parseRepo(input: string): { owner: string; repo: string } | null {
  const m = input.trim().replace(/\.git$/, '').match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/);
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}
