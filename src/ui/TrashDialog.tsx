import { useCallback, useEffect, useState } from 'react';
import { parseCanvas } from '../canvas/model';
import type { TrashItem } from '../vault/trash';
import type { Vault } from '../vault/vault';
import { ConfirmDialog, Dialog } from './Dialog';
import { plural, formatBytes, localDate } from './format';

const nameOf = (p: string) => (p.split('/').pop() ?? p).replace(/\.(md|canvas)$/i, '');
const folderOf = (i: TrashItem) => (i.kind === 'canvas' ? 'Canvas' : i.original.includes('/') ? i.original.slice(0, i.original.lastIndexOf('/')) : 'Vault');
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function TrashDialog(p: {
  open: boolean;
  vault: Vault;
  onClose: () => void;
  /** Something changed; restoredPath is set after a restore. */
  onChanged: (restoredPath?: string, kind?: 'note' | 'canvas' | 'image') => void;
  onToast: (msg: string) => void;
}) {
  const { open, vault, onChanged, onToast } = p;
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ item: TrashItem } | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await vault.listTrash()); // keeps any error from the last action visible
    } catch (e) {
      setError(errMsg(e));
    }
  }, [vault]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSelected(null);
    setPreview(null);
    void load();
  }, [open, load]);

  const select = async (item: TrashItem) => {
    setSelected(item.trashPath);
    try {
      if (item.kind === 'image') return setPreview(`Image, ${Math.max(1, Math.round(item.size / 1024))} KB`);
      const text = await vault.storage.readText(item.trashPath);
      setPreview(item.kind === 'canvas' ? `Canvas with ${parseCanvas(text).doc.nodes.length} cards` : text.slice(0, 2000));
    } catch (e) {
      setPreview(`Could not read this item: ${errMsg(e)}`);
    }
  };

  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
    await load();
  };

  const total = items?.reduce((n, i) => n + i.size, 0) ?? 0;
  const groups = new Map<string, TrashItem[]>();
  for (const i of items ?? []) {
    const key = localDate(i.trashedAt);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }

  return (
    <>
      <Dialog title="Trash" open={open && confirm === null} onClose={p.onClose}>
        {items === null ? (
          <p className="muted">Loading…</p>
        ) : items.length === 0 ? (
          <p>Trash is empty.</p>
        ) : (
          <>
            <p className="muted small" data-testid="trash-total">
              {plural(items.length, 'item')} · {formatBytes(total)}. Items stay here until you delete them.
            </p>
            <div className="trash-list">
              {[...groups].map(([day, list]) => (
                <section key={day}>
                  <h3 className="pane-title">{day}</h3>
                  <ul className="link-list">
                    {list.map((i) => (
                      <li key={i.trashPath} className={selected === i.trashPath ? 'trash-row selected' : 'trash-row'} data-testid="trash-row">
                        <button type="button" className="trash-main" aria-pressed={selected === i.trashPath} onClick={() => void select(i)}>
                          <span className="trash-name">{nameOf(i.original)}</span>
                          <span className="muted small">
                            {folderOf(i)} · {i.trashedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · {formatBytes(i.size)}
                          </span>
                        </button>
                        <span className="trash-actions">
                          <button
                            type="button"
                            className="btn small"
                            disabled={busy}
                            aria-label={`Restore ${nameOf(i.original)}`}
                            onClick={() =>
                              void act(async () => {
                                const to = await vault.restoreFromTrash(i.trashPath);
                                onToast(`Restored to ${to}`);
                                onChanged(to, i.kind);
                              })
                            }
                          >
                            Restore
                          </button>
                          <button type="button" className="btn small danger" disabled={busy} aria-label={`Delete ${nameOf(i.original)} forever`} onClick={() => setConfirm({ item: i })}>
                            Delete forever
                          </button>
                        </span>
                        {selected === i.trashPath && preview !== null && (
                          <pre className="trash-preview" data-testid="trash-preview">
                            {preview}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          {items && items.length > 0 && (
            <button type="button" className="btn danger" onClick={() => setConfirm('all')}>
              Empty Trash
            </button>
          )}
          <button type="button" className="btn primary" onClick={p.onClose}>
            Done
          </button>
        </div>
      </Dialog>
      <ConfirmDialog
        title="Delete forever?"
        message={confirm && confirm !== 'all' ? `Delete “${nameOf(confirm.item.original)}” forever? This can’t be undone.` : ''}
        open={open && confirm !== null && confirm !== 'all'}
        confirmLabel="Delete forever"
        destructive
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          if (c && c !== 'all')
            void act(async () => {
              await vault.deleteFromTrash(c.item.trashPath);
              onToast('Deleted forever');
              onChanged();
            });
        }}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        title="Empty Trash?"
        message={`Permanently delete ${items?.length ?? 0} items (${formatBytes(total)})? This can’t be undone.`}
        open={open && confirm === 'all'}
        confirmLabel="Empty Trash"
        destructive
        onConfirm={() => {
          setConfirm(null);
          void act(async () => {
            await vault.emptyTrash();
            onToast('Trash emptied');
            onChanged();
          });
        }}
        onClose={() => setConfirm(null)}
      />
    </>
  );
}
