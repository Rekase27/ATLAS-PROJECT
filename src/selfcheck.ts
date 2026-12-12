import { OpfsStorage } from './storage/opfs';
import { Vault } from './vault/vault';

/**
 * Runs a write/read/conflict/trash round trip against real OPFS in an isolated
 * scratch vault (never the user's vault), then cleans up the scratch files.
 */
export async function runStorageSelfCheck(): Promise<{ ok: boolean; steps: string[] }> {
  const steps: string[] = [];
  try {
    const storage = await OpfsStorage.open(`atlas-selfcheck-${Date.now()}`);
    const vault = new Vault(storage);
    const note = await vault.create('Check/note.md', '# Self check\n');
    steps.push('create');
    const saved = await vault.save(note.path, '# Self check\nedited\n', note.hash);
    if (saved.status !== 'saved') throw new Error(`save returned ${saved.status}`);
    steps.push('save');
    const conflict = await vault.save(note.path, 'stale edit', note.hash);
    if (conflict.status !== 'conflict') throw new Error('expected conflict');
    if ((await storage.readText(note.path)) !== '# Self check\nedited\n') throw new Error('original was modified');
    steps.push('conflict-copy');
    const trashed = await vault.trash(note.path);
    if ((await storage.readText(trashed)) !== '# Self check\nedited\n') throw new Error('trash lost content');
    steps.push('trash');
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(storage.vaultName, { recursive: true });
    steps.push('cleanup');
    return { ok: true, steps };
  } catch (e) {
    steps.push(`error: ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, steps };
  }
}
