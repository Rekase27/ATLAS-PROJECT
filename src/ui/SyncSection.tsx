import { useState } from 'react';
import type { SyncStatus } from '../app/useSync';

export function relativeTime(iso: string | undefined, now = Date.now()): string {
  if (!iso) return 'not yet';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** Settings → Sync with GitHub: connect a private repository so Claude can read and write the vault. */
export function SyncSection(p: {
  status: SyncStatus;
  onConnect: (repo: string, token: string) => Promise<string | null>;
  onSyncNow: () => void;
  onDisconnect: () => void;
}) {
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const s = p.status;

  return (
    <section aria-labelledby="sync-heading" className="settings-section">
      <h3 id="sync-heading">Sync with GitHub</h3>
      {s.kind === 'off' ? (
        <>
          <p className="muted">
            Keeps a copy of your notes in a <strong>private</strong> GitHub repository. Claude can then read your vault and add notes to it (in a
            Claude folder) from any chat, and you get an off-device backup. Notes sync when you save, open or leave the app.
          </p>
          <form
            className="sync-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              void p.onConnect(repo, token).then((err) => {
                setBusy(false);
                setError(err);
                if (!err) setToken('');
              });
            }}
          >
            <label className="field">
              <span>Repository</span>
              <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="you/atlas-vault" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            </label>
            <label className="field">
              <span>GitHub token</span>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="github_pat_…"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
              <small className="field-hint">
                A fine-grained token with access to this one repository and "Contents: Read and write". It stays on this device.
              </small>
            </label>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <div className="dialog-actions start">
              <button type="submit" className="btn primary" disabled={busy || !repo.trim() || !token.trim()}>
                {busy ? 'Checking…' : 'Connect'}
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          <dl className="props">
            <dt>Repository</dt>
            <dd data-testid="sync-repo">{s.repo} (private)</dd>
            <dt>Last sync</dt>
            <dd data-testid="sync-status">
              {s.kind === 'syncing' ? 'Syncing…' : relativeTime(s.lastSync)}
              {s.kind === 'idle' && s.last && (s.last.uploaded.length || s.last.downloaded.length || s.last.conflicts.length)
                ? ` — ${[
                    s.last.uploaded.length && `${s.last.uploaded.length} sent`,
                    s.last.downloaded.length && `${s.last.downloaded.length} received`,
                    s.last.conflicts.length && `${s.last.conflicts.length} kept as copies`,
                  ]
                    .filter(Boolean)
                    .join(', ')}`
                : ''}
            </dd>
          </dl>
          {s.kind === 'error' && (
            <p className="error-text" role="alert" data-testid="sync-error">
              {s.message}
            </p>
          )}
          <div className="dialog-actions start">
            <button type="button" className="btn" onClick={p.onSyncNow} disabled={s.kind === 'syncing'}>
              Sync now
            </button>
            {confirmOff ? (
              <>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    setConfirmOff(false);
                    p.onDisconnect();
                  }}
                >
                  Disconnect
                </button>
                <button type="button" className="btn" onClick={() => setConfirmOff(false)}>
                  Keep syncing
                </button>
              </>
            ) : (
              <button type="button" className="btn" onClick={() => setConfirmOff(true)}>
                Disconnect…
              </button>
            )}
          </div>
          {confirmOff && <p className="muted small-print">Disconnecting forgets the token on this iPad. Your notes and the repository stay as they are.</p>}
        </>
      )}
    </section>
  );
}
