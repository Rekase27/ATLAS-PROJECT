import { useEffect, useState } from 'react';
import { getPlatformReport, requestPersistence, type PlatformReport } from './platform';
import { runStorageSelfCheck } from './selfcheck';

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

export function App() {
  const [report, setReport] = useState<PlatformReport | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; steps: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getPlatformReport().then(setReport, (e) => console.error(e));
  }, []);

  const onPersist = async () => {
    await requestPersistence();
    setReport(await getPlatformReport());
  };

  const onCheck = async () => {
    setBusy(true);
    setCheck(await runStorageSelfCheck());
    setBusy(false);
  };

  return (
    <main className="shell">
      <h1>ATLAS</h1>
      <p className="subtitle">Visual knowledge environment — foundation build</p>
      <section aria-labelledby="env-heading" className="card">
        <h2 id="env-heading">Environment</h2>
        {report ? (
          <dl>
            <dt>Local file storage (OPFS)</dt>
            <dd data-testid="opfs">{report.opfs.available ? 'Available' : `Unavailable — ${report.opfs.reason}`}</dd>
            <dt>Persistent storage</dt>
            <dd data-testid="persisted">
              {report.persisted === null ? 'API unavailable' : report.persisted ? 'Granted' : 'Not granted'}{' '}
              {report.persisted === false && (
                <button type="button" onClick={onPersist}>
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
      </section>
      <section aria-labelledby="check-heading" className="card">
        <h2 id="check-heading">Storage self-check</h2>
        <p>Creates, edits, conflicts and trashes a note in a temporary scratch vault, then removes it.</p>
        <button type="button" onClick={onCheck} disabled={busy}>
          {busy ? 'Running…' : 'Run self-check'}
        </button>
        {check && (
          <p data-testid="selfcheck-result" className={check.ok ? 'ok' : 'fail'}>
            {check.ok ? 'PASS' : 'FAIL'}: {check.steps.join(' → ')}
          </p>
        )}
      </section>
    </main>
  );
}
