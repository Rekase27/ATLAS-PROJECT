import { plural } from './format';
import type { ImportPlan } from '../backup/import';
import { Dialog } from './Dialog';
import { localDate } from './format';

function Group({ count, label, items }: { count: number; label: string; items: string[] }) {
  if (count === 0) return null;
  return (
    <details className="import-group">
      <summary>
        <strong>{count}</strong> {label}
      </summary>
      <ul className="link-list small">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </details>
  );
}

export function ImportDialog(p: {
  open: boolean;
  fileName: string;
  plan: ImportPlan | null;
  progress: { done: number; total: number } | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const plan = p.plan;
  const of = (s: string) => plan?.entries.filter((e) => e.status === s) ?? [];
  const added = of('new');
  const same = of('identical');
  const differ = of('differs');
  const n = added.length + differ.length;
  return (
    <Dialog title={`Import ${p.fileName}`} open={p.open} onClose={p.onClose}>
      {plan && (
        <>
          {plan.exportedAt && <p className="muted small">Exported from ATLAS on {localDate(new Date(plan.exportedAt))}</p>}
          <div className="import-groups" data-testid="import-summary">
            <Group count={added.length} label={added.length === 1 ? "new file to add" : "new files to add"} items={added.map((e) => e.path)} />
            <Group count={same.length} label="already in your vault (skipped)" items={same.map((e) => e.path)} />
            <Group
              count={differ.length}
              label={differ.length === 1 ? "differs from your version. Yours stays; theirs is saved as a copy" : "differ from your version. Yours stay; theirs are saved as copies"}
              items={differ.map((e) => `${e.path} → ${e.copyPath}`)}
            />
            <Group count={plan.skipped.length} label="not imported" items={plan.skipped.map((s) => `${s.name} (${s.reason})`)} />
          </div>
          {n === 0 && (
            <p>
              {same.length > 0
                ? 'Nothing to import — everything in this zip is already in your vault.'
                : 'Nothing to import — this zip has no notes or canvases ATLAS can use.'}
            </p>
          )}
          <p className="muted small">Nothing in your vault is overwritten.</p>
          {p.progress && (
            <p role="status">
              Importing {p.progress.done} of {p.progress.total}…
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={p.onClose} disabled={p.progress !== null} autoFocus>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={n === 0 || p.progress !== null} onClick={p.onConfirm}>
              Import {plural(n, 'file')}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
