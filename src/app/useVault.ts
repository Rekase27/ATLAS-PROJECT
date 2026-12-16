import { useCallback, useEffect, useState } from 'react';
import { MemoryStorage } from '../storage/memory';
import { OpfsStorage, probeOpfs } from '../storage/opfs';
import { Vault } from '../vault/vault';
import { buildTree, type TreeNode } from '../vault/tree';

export type VaultState =
  | { status: 'loading' }
  | { status: 'ready'; vault: Vault; tree: TreeNode[]; persistent: boolean; warning?: string; blockedReason?: string }
  | { status: 'error'; message: string };

export const DEFAULT_VAULT_NAME = 'vault';

/**
 * Opens the device vault in OPFS. If OPFS is blocked (e.g. Private Browsing) it falls back
 * to an in-memory vault and reports persistent=false so the UI can warn that nothing is saved.
 */
export function useVault() {
  const [state, setState] = useState<VaultState>({ status: 'loading' });

  const refresh = useCallback(async (vault: Vault, extra: { persistent: boolean; warning?: string; blockedReason?: string }) => {
    const entries = await vault.storage.list();
    setState({ status: 'ready', vault, tree: buildTree(entries), ...extra });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const probe = await probeOpfs();
        if (probe.available) {
          const vault = new Vault(await OpfsStorage.open(DEFAULT_VAULT_NAME));
          if (!cancelled) await refresh(vault, { persistent: true });
        } else {
          const vault = new Vault(new MemoryStorage());
          if (!cancelled)
            await refresh(vault, {
              persistent: false,
              ...(probe.reason === undefined ? {} : { blockedReason: probe.reason }),
              warning: `Local storage is unavailable (${probe.reason}). Notes in this session are temporary and will be lost when the page closes.`,
            });
        }
      } catch (e) {
        if (!cancelled) setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const reload = useCallback(async () => {
    if (state.status !== 'ready') return;
    const extra = {
      persistent: state.persistent,
      ...(state.warning === undefined ? {} : { warning: state.warning }),
      ...(state.blockedReason === undefined ? {} : { blockedReason: state.blockedReason }),
    };
    await refresh(state.vault, extra);
  }, [state, refresh]);

  return { state, reload };
}
