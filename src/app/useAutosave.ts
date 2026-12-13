import { useCallback, useEffect, useRef, useState } from 'react';
import type { SaveResult } from '../vault/vault';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

interface Options {
  /** Hash-checked save, e.g. vault.save or vault.saveCanvas bound to the path. */
  save: (content: string, baseHash: string) => Promise<SaveResult>;
  path: string;
  initialContent: string;
  initialHash: string;
  delayMs?: number;
  onSaved: (path: string, content: string, hash: string) => void;
  /** The note changed elsewhere: the edit was written to conflictPath and the original kept. */
  onConflict: (path: string, conflictPath: string, content: string) => void;
}

/**
 * Debounced autosave through a hash-checked Vault save (never overwrites concurrent changes).
 * Saves are serialized; pending edits are flushed on blur, note switch, and when the page is hidden.
 */
export function useAutosave({ save, path, initialContent, initialHash, delayMs = 800, onSaved, onConflict }: Options) {
  const [text, setTextState] = useState(initialContent);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef(initialContent);
  const savedRef = useRef(initialContent);
  const hashRef = useRef(initialHash);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedRef = useRef(false); // after a conflict this editor no longer writes to `path`
  const cbRef = useRef({ onSaved, onConflict, save });
  cbRef.current = { onSaved, onConflict, save };

  const flush = useCallback((): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    chainRef.current = chainRef.current.then(async () => {
      const content = textRef.current;
      if (stoppedRef.current || content === savedRef.current) return;
      setStatus('saving');
      try {
        const r = await cbRef.current.save(content, hashRef.current);
        if (r.status === 'conflict') {
          stoppedRef.current = true;
          savedRef.current = content;
          cbRef.current.onConflict(path, r.conflictPath, content);
          return;
        }
        hashRef.current = r.hash;
        savedRef.current = content;
        setError(null);
        cbRef.current.onSaved(path, content, r.hash);
        setStatus(textRef.current === content ? 'saved' : 'dirty');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setStatus('error');
      }
    });
    return chainRef.current;
  }, [path]);

  const setText = useCallback(
    (value: string) => {
      textRef.current = value;
      setTextState(value);
      setStatus(value === savedRef.current ? 'saved' : 'dirty');
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void flush(), delayMs);
    },
    [flush, delayMs],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const onPageHide = () => void flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      void flush(); // switching notes or unmounting: never drop pending edits
    };
  }, [flush]);

  return { text, setText, status, error, flush };
}
