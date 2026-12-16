import { Icon } from './Icon';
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
      {p.showInstall && p.onInstall && (
        <button type="button" className="footer-row install-row" onClick={p.onInstall} data-testid="install-hint">
          <Icon name="add-home" size={18} />
          Install on Home Screen
        </button>
      )}
      <button type="button" className="footer-row" onClick={p.onOpenTrash} data-testid="trash-button">
        <Icon name="trash" size={18} />
        Trash <span className="footer-count">({p.trashCount})</span>
      </button>
    </div>
  );
}
