import { useEffect, useState } from 'react';
import { getPlatformReport, requestPersistence, type PlatformReport } from '../platform';
import { runStorageSelfCheck } from '../selfcheck';
import { Dialog } from './Dialog';
import { SHORTCUTS } from '../app/shortcuts';
import { formatBytes } from './format';
import { BackupSection } from './BackupSection';
import { SyncSection } from './SyncSection';
import { VaultCheckSection } from './VaultCheckSection';
import type { CheckFinding } from '../vault/check';
import type { Vault } from '../vault/vault';
import type { ExportInfo } from '../backup/reminder';

const SHORTCUT_NAMES = {
  'new-note': 'New note',
  'toggle-sidebar': 'Show/hide sidebar',
  'toggle-inspector': 'Show/hide inspector',
  'open-settings': 'Settings',
  'toggle-mode': 'Switch Edit / Preview',
  'quick-open': 'Open note by name',
  search: 'Search all notes',
  'ask-claude': 'Ask AI about notes',
} as const;

export interface BackupProps {
  lastExport: ExportInfo | null;
  busy: string | null;
  onExport: () => void;
  onImportFile: (file: File) => void;
}

export function SettingsPanel({
  open,
  onClose,
  onRebuildIndex,
  backup,
  onOpenTrash,
  vault,
  onOpenFinding,
  onRecovery,
  onInstallHelp,
  onOpenAIIntegrations,
  sync,
}: {
  open: boolean;
  onClose: () => void;
  onRebuildIndex: () => Promise<number>;
  backup: BackupProps;
  onOpenTrash: () => void;
  vault: Vault;
  onOpenFinding: (f: CheckFinding) => void;
  onRecovery: (path:string)=>void;
  onInstallHelp?: () => void;
  onOpenAIIntegrations?: () => void;
  sync?: Parameters<typeof SyncSection>[0];
}) {
  const [trashBytes, setTrashBytes] = useState<number | null>(null);
  useEffect(() => {
    if (open)
      vault.listTrash().then(
        (items) => setTrashBytes(items.reduce((n, i) => n + i.size, 0)),
        () => setTrashBytes(null),
      );
  }, [open, vault]);
  const [rebuilt, setRebuilt] = useState<string | null>(null);
  const [report, setReport] = useState<PlatformReport | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; steps: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) getPlatformReport().then(setReport, (e) => console.error(e));
  }, [open]);

  return (
    <Dialog title="Settings" open={open} onClose={onClose}>
      <BackupSection {...backup} showRisk={report !== null && report.persisted === false && !report.standalone} />
      {sync && <SyncSection {...sync} />}
      {onOpenAIIntegrations && <section className="settings-section"><h3>AI Integrations</h3><button type="button" className="btn" onClick={onOpenAIIntegrations}>Manage Atlas MCP</button></section>}
      <section aria-labelledby="env-heading" className="settings-section">
        <h3 id="env-heading">This device</h3>
        {report ? (
          <dl className="props">
            <dt>Persistent storage</dt>
            <dd data-testid="persisted">
              {report.persisted === null ? 'API unavailable' : report.persisted ? 'Granted' : 'Not granted'}
              {report.persisted === false && (
                <button
                  type="button"
                  className="btn small"
                  onClick={async () => {
                    await requestPersistence();
                    setReport(await getPlatformReport());
                  }}
                >
                  Request
                </button>
              )}
            </dd>
            <dt>Launched from Home Screen</dt>
            <dd>
              {report.standalone ? 'Yes' : 'No'}
              {!report.standalone && onInstallHelp && (
                <button type="button" className="btn small" onClick={onInstallHelp}>
                  How to install
                </button>
              )}
            </dd>
            <dt>Storage used</dt>
            <dd data-testid="storage-used">
              {report.quota && report.quota.quota > 0
                ? `About ${formatBytes(report.quota.usage)} of ${formatBytes(report.quota.quota)} (${Math.round((report.quota.usage / report.quota.quota) * 100)}%)`
                : 'Unknown'}
            </dd>
            <dt>Trash</dt>
            <dd>
              {trashBytes !== null && <span className="muted">{formatBytes(trashBytes)}</span>}
              <button type="button" className="btn small" onClick={onOpenTrash}>
                Open Trash
              </button>
            </dd>
          </dl>
        ) : (
          <p>Checking…</p>
        )}
        <p className="muted">iCloud sync is not available yet. Notes are stored only on this device, in this browser.</p>
      </section>
      <section aria-labelledby="keys-heading" className="settings-section">
        <h3 id="keys-heading">Keyboard shortcuts</h3>
        <dl className="props">
          {SHORTCUTS.map((s) => (
            <div key={s.command} style={{ display: 'contents' }}>
              <dt>{SHORTCUT_NAMES[s.command]}</dt>
              <dd className="mono">{s.altLabel ? `${s.label} or ${s.altLabel}` : s.label}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="adv-heading" className="settings-section advanced">
        <h3 id="adv-heading" className="settings-group">Advanced</h3>
        {report && (
          <dl className="props">
            <dt>Local file storage (OPFS)</dt>
            <dd data-testid="opfs">
              {report.opfs.available
                ? report.opfs.mode === 'worker'
                  ? 'Available (compatibility mode for this Safari)'
                  : 'Available'
                : `Unavailable — ${report.opfs.reason}`}
            </dd>
            <dt>Cross-tab write locks</dt>
            <dd>{report.webLocks ? 'Available' : 'Unavailable'}</dd>
          </dl>
        )}
      </section>
      <section aria-labelledby="check-heading" className="settings-section">
        <h3 id="check-heading">Storage self-check</h3>
        <p className="muted">Creates, edits, conflicts and trashes a note in a temporary scratch vault, then removes it. Your notes are not touched.</p>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setCheck(await runStorageSelfCheck());
            setBusy(false);
          }}
        >
          {busy ? 'Running…' : 'Run self-check'}
        </button>
        {check && (
          <p data-testid="selfcheck-result" className={check.ok ? 'ok' : 'fail'}>
            {check.ok ? 'PASS' : 'FAIL'}: {check.steps.join(' → ')}
          </p>
        )}
      </section>
      <section aria-labelledby="index-heading" className="settings-section">
        <h3 id="index-heading">Index</h3>
        <p className="muted">Links, backlinks and tags are derived from your Markdown files. Rebuilding re-reads every note; it never changes them.</p>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            setRebuilt('Rebuilding…');
            try {
              const n = await onRebuildIndex();
              setRebuilt(`Rebuilt from ${n} notes.`);
            } catch (e) {
              setRebuilt(`Failed: ${e instanceof Error ? e.message : String(e)}`);
            }
          }}
        >
          Rebuild index
        </button>
        {rebuilt && <p data-testid="rebuild-result">{rebuilt}</p>}
        <VaultCheckSection vault={vault} onOpen={onOpenFinding} onRecovery={onRecovery} />
      </section>
      <div className="dialog-actions">
        <button autoFocus type="button" className="btn primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
