import { useCallback, useEffect, useRef, useState } from 'react';
import type { Vault } from '../vault/vault';
import { GitHubApi, RemoteMovedError } from '../sync/github';
import { clearSyncConfig, loadSyncConfig, loadSyncState, parseRepo, saveSyncConfig, saveSyncState, type SyncConfig } from '../sync/config';
import { syncOnce, type SyncResult, type SyncProgress } from '../sync/sync';
import { AGENTS_NOTE, AGENTS_NOTE_PATH, CLAUDE_NOTE, CLAUDE_NOTE_PATH } from '../sync/claudeNote';

export type SyncStatus =
  | { kind: 'off' }
  | { kind: 'idle'; repo: string; lastSync?: string; last?: SyncResult }
  | { kind: 'syncing'; repo: string; lastSync?: string; last?: SyncResult; progress?:SyncProgress }
  | { kind: 'error'; repo: string; message: string; lastSync?: string; last?: SyncResult };

/** While the app is open and visible, sync this often (plus on opening, on returning to the app and on leaving it). */
const INTERVAL_MS = 60_000;

/**
 * Keeps the vault in step with a private GitHub repository (see src/sync/sync.ts).
 * `beforeSync` flushes unsaved typing; `afterLocalChange` refreshes the tree, index and open note.
 */
export function useSync(vault: Vault | null, beforeSync: () => Promise<boolean>, afterLocalChange: (paths: string[]) => Promise<void>) {
  const [status, setStatus] = useState<SyncStatus>({ kind: 'off' });
  const config = useRef<SyncConfig | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const last = useRef<SyncResult | undefined>(undefined);
  const hooks = useRef({ beforeSync, afterLocalChange });
  hooks.current = { beforeSync, afterLocalChange };

  const repoName = () => (config.current ? `${config.current.owner}/${config.current.repo}` : '');

  const syncNow = useCallback(async (): Promise<void> => {
    if (!vault || !config.current) return;
    if (running.current) return running.current; // one sync at a time; callers share it
    const cfg = config.current;
    const execute = async () => {
      let state = await loadSyncState(vault, cfg);
      setStatus({ kind: 'syncing', repo: repoName(), ...(last.current?{last:last.current}:{}), ...(state.lastSync ? { lastSync: state.lastSync } : {}) });
      try {
        if (!(await hooks.current.beforeSync())) throw new Error('Sync paused: the current note has unsaved changes.');
        const api = new GitHubApi(cfg.owner, cfg.repo, cfg.token, cfg.branch);
        const progress=(value:SyncProgress)=>setStatus(s=>s.kind==='syncing'?{...s,progress:value}:s);
        let out;
        try {
          out = await syncOnce(vault, api, state, new Date(), progress);
        } catch (e) {
          if (!(e instanceof RemoteMovedError)) throw e;
          out = await syncOnce(vault, api, state, new Date(), progress); // the branch moved under us: once more from the new head
        }
        state = out.state;
        last.current=out.result;
        await saveSyncState(vault, cfg, state);
        if (out.result.localChanged.length) await hooks.current.afterLocalChange(out.result.localChanged);
        setStatus({ kind: 'idle', repo: repoName(), last: out.result, ...(state.lastSync ? { lastSync: state.lastSync } : {}) });
      } catch (e) {
        const message = !navigator.onLine ? 'Offline. ATLAS will sync when you are back online.' : e instanceof Error ? e.message : String(e);
        setStatus({ kind: 'error', repo: repoName(), message, ...(last.current?{last:last.current}:{}), ...(state.lastSync ? { lastSync: state.lastSync } : {}) });
      }
    };
    const run = navigator.locks ? navigator.locks.request("atlas:sync",execute) : execute();
    running.current = run;
    try {
      await run;
    } finally {
      running.current = null;
    }
  }, [vault]);

  // Load the saved connection, then sync once.
  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    void loadSyncConfig(vault).then(async (c) => {
      if (cancelled) return;
      config.current = c;
      if (!c) return setStatus({ kind: 'off' });
      const s = await loadSyncState(vault, c);
      setStatus({ kind: 'idle', repo: `${c.owner}/${c.repo}`, ...(s.lastSync ? { lastSync: s.lastSync } : {}) });
      void syncNow();
    });
    return () => {
      cancelled = true;
    };
  }, [vault, syncNow]);

  // Sync when coming back to the app, when leaving it, every minute while visible, and when the network returns.
  useEffect(() => {
    if (!vault) return;
    const onVisibility = () => void syncNow();
    const onOnline = () => void syncNow();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void syncNow();
    }, INTERVAL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      clearInterval(timer);
    };
  }, [vault, syncNow]);

  /** Checks the repository and token, refuses public repositories, saves the connection and syncs. */
  const connect = useCallback(
    async (repoInput: string, token: string): Promise<string | null> => {
      if (!vault) return 'The vault is not ready yet.';
      const parsed = parseRepo(repoInput);
      if (!parsed) return 'Enter the repository as owner/name, for example Rekase27/atlas-vault.';
      const t = token.trim();
      if (!t) return 'Paste the token from GitHub.';
      try {
        const info = await new GitHubApi(parsed.owner, parsed.repo, t).info();
        if (!info.private) return 'This repository is public: anyone could read your notes. Make it private on GitHub first.';
        if (!info.canPush) return 'The token can read but not write. Give it "Contents: Read and write" on this repository.';
        const cfg: SyncConfig = { owner: parsed.owner, repo: parsed.repo, branch: info.defaultBranch || 'main', token: t };
        await saveSyncConfig(vault, cfg);
        // Tell Claude and other agents how to use the vault. Each file is skipped if the repository already has one:
        // it arrives with the first sync.
        const remote = await (async () => {
          const api = new GitHubApi(cfg.owner, cfg.repo, cfg.token, cfg.branch);
          const head = await api.head();
          return new Set(head ? (await api.files(head.treeSha)).map((f) => f.path) : []);
        })();
        const added: string[] = [];
        for (const [path, text] of [
          [CLAUDE_NOTE_PATH, CLAUDE_NOTE],
          [AGENTS_NOTE_PATH, AGENTS_NOTE],
        ] as const) {
          if (!remote.has(path) && !(await vault.storage.exists(path))) {
            await vault.create(path, text);
            added.push(path);
          }
        }
        if (added.length) await hooks.current.afterLocalChange(added);
        config.current = cfg;
        setStatus({ kind: 'idle', repo: `${cfg.owner}/${cfg.repo}` });
        void syncNow();
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
    [vault, syncNow],
  );

  const disconnect = useCallback(async () => {
    if (!vault) return;
    await running.current?.catch(() => undefined);
    await clearSyncConfig(vault);
    config.current = null;
    last.current=undefined;
    setStatus({ kind: 'off' });
  }, [vault]);

  return { status, syncNow, connect, disconnect };
}
