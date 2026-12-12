import { useEffect, useState } from 'react';
import { getPlatformReport, requestPersistence, type PlatformReport } from '../platform';
import { runStorageSelfCheck } from '../selfcheck';
import { Dialog } from './Dialog';
import { SHORTCUTS } from '../app/shortcuts';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

const SHORTCUT_NAMES = {
  'new-note': 'New note',
  'toggle-sidebar': 'Show/hide sidebar',
  'toggle-inspector': 'Show/hide inspector',
  'open-settings': 'Settings',
} as const;

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [report, setReport] = useState<PlatformReport | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; steps: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) getPlatformReport().then(setReport, (e) => console.error(e));
  }, [open]);

  return (
    <Dialog title="Settings" open={open} onClose={onClose}>
      <section aria-labelledby="env-heading" className="settings-section">
        <h3 id="env-heading">Storage on this device</h3>
        {report ? (
          <dl className="props">
            <dt>Local file storage (OPFS)</dt>
            <dd data-testid="opfs">{report.opfs.available ? 'Available' : `Unavailable — ${report.opfs.reason}`}</dd>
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
            <dd>{report.standalone ? 'Yes' : 'No'}</dd>
            <dt>Storage used</dt>
            <dd>{report.quota ? `${formatBytes(report.quota.usage)} of ${formatBytes(report.quota.quota)}` : 'Unknown'}</dd>
            <dt>Cross-tab write locks</dt>
            <dd>{report.webLocks ? 'Available' : 'Unavailable'}</dd>
          </dl>
        ) : (
          <p>Checking…</p>
        )}
        <p className="muted">iCloud sync is not available yet. Notes are stored only on this device, in this browser.</p>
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
      <section aria-labelledby="keys-heading" className="settings-section">
        <h3 id="keys-heading">Keyboard shortcuts</h3>
        <dl className="props">
          {SHORTCUTS.map((s) => (
            <div key={s.command} style={{ display: 'contents' }}>
              <dt>{SHORTCUT_NAMES[s.command]}</dt>
              <dd className="mono">{s.label}</dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="dialog-actions">
        <button type="button" className="btn primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
