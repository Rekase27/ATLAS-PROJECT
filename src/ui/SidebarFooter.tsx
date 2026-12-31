import { Icon } from './Icon';
import type { SyncStatus } from '../app/useSync';
import { relativeTime } from './SyncSection';
import type { StorageLevel } from '../storage/quota';

export function SidebarFooter(p: {
  trashCount: number;
  reminder: number | null;
  storage: StorageLevel;
  storagePct: number | null;
  exportBusy: boolean;
  onExport: () => void;
  onDismissReminder: () => void;
  onOpenTrash: () => void;
  showInstall?: boolean;
  onInstall?: () => void;
  sync?: SyncStatus;
  onOpenSync?: () => void;
  onOpenAIIntegrations?: () => void;
}) {
  return (
    <div className="sidebar-footer">
      {p.storage !== 'ok' && p.storagePct !== null && (
        <p className={p.storage === 'critical' ? 'footer-notice urgent' : 'footer-notice'} role="status" data-testid="storage-notice">
          {p.storage === 'critical'
            ? `Storage about ${p.storagePct}% full — export a backup and empty the Trash`
            : `Storage about ${p.storagePct}% full`}
        </p>
      )}
      {p.reminder !== null && (
        <div className="footer-notice" data-testid="backup-reminder">
          <span>{p.reminder === 0 ? 'No backup yet' : `Not backed up for ${p.reminder} days`}</span>
          <button type="button" className="btn small" onClick={p.onExport} disabled={p.exportBusy}>
            {p.exportBusy ? 'Preparing…' : 'Export'}
          </button>
          <button type="button" className="btn small" onClick={p.onDismissReminder}>
            Dismiss
          </button>
        </div>
      )}
      {p.sync && p.sync.kind !== 'off' && p.onOpenSync && (
        <button type="button" className={p.sync.kind === 'error' ? 'footer-row sync-row error' : 'footer-row sync-row'} onClick={p.onOpenSync} data-testid="sync-row">
          <Icon name="sync" size={18} />
          {p.sync.kind === 'syncing' ? 'Syncing…' : p.sync.kind === 'error' ? 'Sync problem' : `Synced ${relativeTime(p.sync.lastSync)}`}
        </button>
      )}
      {p.showInstall && p.onInstall && (
        <button type="button" className="footer-row install-row" onClick={p.onInstall} data-testid="install-hint">
          <Icon name="add-home" size={18} />
          Install on Home Screen
        </button>
      )}
      {p.onOpenAIIntegrations && <button type="button" className="footer-row" onClick={p.onOpenAIIntegrations} data-testid="ai-integrations-button"><Icon name="sparkle" size={18} /> AI Integrations</button>}
      <button type="button" className="footer-row" onClick={p.onOpenTrash} data-testid="trash-button">
        <Icon name="trash" size={18} />
        Trash <span className="footer-count">({p.trashCount})</span>
      </button>
    </div>
  );
}
