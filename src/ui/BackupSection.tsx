import { useRef } from 'react';
import { relativeDays, type ExportInfo } from '../backup/reminder';
import { formatBytes } from './format';

export function BackupSection(p: {
  lastExport: ExportInfo | null;
  showRisk: boolean;
  busy: string | null;
  onExport: () => void;
  onImportFile: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <section aria-labelledby="backup-heading" className="settings-section">
      <h3 id="backup-heading">Backup</h3>
      <p data-testid="last-export">
        {p.lastExport
          ? `Last export: ${relativeDays(p.lastExport.at, Date.now())} (${p.lastExport.files} notes and canvases, ${formatBytes(p.lastExport.bytes)})`
          : 'Never exported'}
      </p>
      {p.showRisk && (
        <p className="muted small" data-testid="backup-risk">
          Safari may clear data for websites you don't use for a while. Add ATLAS to your Home Screen and export regularly — an export saved in Files
          is your only copy outside this device.
        </p>
      )}
      <div className="button-row">
        <button type="button" className="btn primary" disabled={p.busy !== null} onClick={p.onExport}>
          Export vault…
        </button>
        <button type="button" className="btn" disabled={p.busy !== null} onClick={() => input.current?.click()}>
          Import from zip…
        </button>
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          className="sr-only"
          aria-label="Choose zip file"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) p.onImportFile(f);
          }}
        />
      </div>
      {p.busy && (
        <p className="muted small" role="status">
          {p.busy}
        </p>
      )}
    </section>
  );
}
