import { useEffect, useRef, type DependencyList, type RefObject } from 'react';

/** Loads an image stored in the vault (a path, or a ![[name]] embed) for the note at notePath, as a URL or null. */
export type LoadImage = (ref: string, embed: boolean, notePath: string) => Promise<string | null>;

function decodeRef(ref: string): string {
  try {
    return decodeURIComponent(ref);
  } catch {
    return ref;
  }
}

/**
 * Fills in images the Markdown renderer left as <img data-vault-ref> inside `root`, each relative to the note in the
 * nearest [data-note-path] (or the vault root). Runs after every change in `deps`; images already handled are skipped.
 */
export function useVaultImages(root: RefObject<HTMLElement | null>, load: LoadImage | undefined, deps: DependencyList): void {
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    for (const img of el.querySelectorAll<HTMLImageElement>('img[data-vault-ref]:not([data-state])')) {
      img.dataset.state = 'loading';
      const ref = img.dataset.vaultRef ?? '';
      const notePath = img.closest<HTMLElement>('[data-note-path]')?.dataset.notePath ?? '';
      const embed = img.hasAttribute('data-embed');
      void (loadRef.current?.(ref, embed, notePath) ?? Promise.resolve(null))
        .catch(() => null)
        .then((url) => {
          if (!img.isConnected) return;
          if (url) {
            img.src = url;
            img.dataset.state = 'ready';
          } else {
            img.dataset.state = 'missing';
            img.title = `Image not found: ${decodeRef(ref)}`;
            if (!img.alt) img.alt = `Image not found: ${decodeRef(ref)}`;
          }
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
