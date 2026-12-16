import { Dialog } from './Dialog';
import type { StorageFix } from '../app/installHelp';

/** Safari's Share glyph, drawn inline so the step reads like the button the person has to find. */
function ShareGlyph() {
  return (
    <svg className="inline-glyph" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-label="Share">
      <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

export function InstallGuideDialog(p: { open: boolean; onClose: () => void; onNever?: () => void }) {
  return (
    <Dialog title="Add ATLAS to your Home Screen" open={p.open} onClose={p.onClose}>
      <p className="muted">
        Installed, ATLAS opens full screen and works offline, and Safari is less likely to clear its notes when you haven't opened it for a while.
      </p>
      <ol className="steps">
        <li>
          Tap <ShareGlyph /> <strong>Share</strong> in Safari's toolbar.
        </li>
        <li>
          Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
        </li>
        <li>Open ATLAS from its new Home Screen icon from now on.</li>
      </ol>
      <p className="muted small-print">
        The installed app has its own storage. Export a backup here (Settings → Backup) and import it in the installed app to bring your notes along.
      </p>
      <div className="dialog-actions">
        {p.onNever && (
          <button type="button" className="btn" onClick={p.onNever}>
            Don't show again
          </button>
        )}
        <button type="button" className="btn primary" onClick={p.onClose}>
          Got it
        </button>
      </div>
    </Dialog>
  );
}

const FIRST_STEP: Record<StorageFix, { title: string; body: string }> = {
  update: {
    title: 'Update iPadOS',
    body: "This version of Safari can't save files for websites. Go to Settings → General → Software Update.",
  },
  'own-tab': {
    title: 'Open ATLAS in its own tab',
    body: 'ATLAS is running inside another page (such as an editor preview), and Safari blocks storage there. Copy the address and open it in a normal Safari tab.',
  },
  unblock: {
    title: 'Leave Private Browsing',
    body: 'If the tab bar is dark or says Private, open the same address in a normal tab. Private tabs never keep website data.',
  },
};

export function StorageFixDialog(p: { open: boolean; onClose: () => void; fix: StorageFix; reason?: string }) {
  const first = FIRST_STEP[p.fix];
  return (
    <Dialog title="Notes aren't being saved" open={p.open} onClose={p.onClose}>
      <p className="muted">
        Safari isn't letting ATLAS store files, so this session uses a temporary vault. Anything you write disappears when the tab closes. Export a backup
        before closing if you've written something worth keeping.
      </p>
      <ol className="steps">
        <li>
          <strong>{first.title}.</strong> {first.body}
        </li>
        {p.fix === 'unblock' && (
          <>
            <li>
              <strong>Allow website data.</strong> In Settings → Apps → Safari, turn off <em>Block All Cookies</em>.
            </li>
            <li>
              <strong>Check Lockdown Mode.</strong> If it's on, exclude Safari or this site in Settings → Privacy &amp; Security → Lockdown Mode.
            </li>
          </>
        )}
        <li>
          <strong>Reload the page.</strong> Settings → Advanced should then show <em>Local file storage (OPFS): Available</em>.
        </li>
      </ol>
      <p className="muted small-print">
        Each web address keeps its own vault. If ATLAS opens at a new address (for example a new Codespace), it starts empty, but the old notes are still
        stored under the old address.
      </p>
      {p.reason && <p className="muted small-print mono">Reason reported by Safari: {p.reason}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn primary" onClick={p.onClose}>
          Got it
        </button>
      </div>
    </Dialog>
  );
}
