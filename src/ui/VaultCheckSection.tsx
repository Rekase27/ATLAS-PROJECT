import { useState } from 'react';
import { CHECK_TITLES, checkVault, type CheckFinding, type CheckKind, type CheckReport } from '../vault/check';
import type { RecoveryEntry } from '../storage/recovery';
import type { Vault } from '../vault/vault';

const ORDER = Object.keys(CHECK_TITLES) as CheckKind[];

export function VaultCheckSection({ vault, onOpen, onRecovery }: { vault: Vault; onOpen: (f: CheckFinding) => void; onRecovery:(path:string)=>void }) {
  const [recoveries,setRecoveries]=useState<RecoveryEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="vault-check">
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            setReport(await checkVault(vault));
            setRecoveries(await vault.recoveryEntries());
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Checking…' : 'Check vault'}
      </button>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {report && (
        <div data-testid="check-result" className="check-result">
          {report.findings.length === 0 ? (
            <p>
              No problems found in {report.notes} notes and {report.canvases} canvases.
            </p>
          ) : (
            ORDER.map((kind) => {
              const list = report.findings.filter((f) => f.kind === kind);
              if (!list.length) return null;
              return (
                <details key={kind} className="import-group">
                  <summary>
                    {CHECK_TITLES[kind]} ({list.length})
                  </summary>
                  <ul className="link-list small">
                    {list.map((f, i) => (
                      <li key={`${f.path}:${i}`}>
                        {kind === 'unknown-file' ? (
                          <span>{f.path}</span>
                        ) : (
                          <button type="button" className="link-btn" onClick={() => onOpen(f)}>
                            {f.path}
                          </button>
                        )}{' '}
                        <span className="muted">{f.detail !== f.path.split('/').pop() ? f.detail : ''}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              );
            })
          )}
          {recoveries.length>0&&<section><h4>Interrupted writes ({recoveries.length})</h4><p className="muted small">Verified previous copies are retained. Recovering creates a new file without replacing the current one.</p><ul className="link-list">{recoveries.map(r=><li key={r.id}><span>{r.path}</span> <button className="btn small" disabled={busy} onClick={async()=>{setBusy(true);try{onRecovery(await vault.recoverAsCopy(r));}catch(e){setError(String(e));}finally{setBusy(false);}}}>Recover as copy</button></li>)}</ul></section>}
          <p className="muted small">The check only reads your files. It never changes them.</p>
        </div>
      )}
    </div>
  );
}
