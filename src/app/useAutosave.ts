import { sha256 } from '../storage/hash';
import { useCallback, useEffect, useRef, useState } from 'react';
import { STORAGE_OK_EVENT, isQuotaError } from '../storage/quota';
import type { SaveResult } from '../vault/vault';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

interface Options {
  /** Hash-checked save, e.g. vault.save or vault.saveCanvas bound to the path. */
  save: (path: string, content: string, baseHash: string) => Promise<SaveResult>;
  path: string;
  initialContent: string;
  initialHash: string;
  delayMs?: number;
  onSaved: (path: string, content: string, hash: string) => void;
  /** The note changed elsewhere: the edit was written to conflictPath and the original kept. */
  onConflict: (path: string, conflictPath: string, content: string) => void;
  /** A save threw (e.g. storage full). The text stays in the editor and is retried later. */
  onError?: (path: string, error: unknown, content: string) => void;
}

/**
 * Debounced autosave through a hash-checked Vault save (never overwrites concurrent changes).
 * Saves are serialized; pending edits are flushed on blur, note switch, and when the page is hidden.
 */
export function useAutosave({ save, path, initialContent, initialHash, delayMs = 800, onSaved, onConflict, onError }: Options) {
  const [text, setTextState] = useState(initialContent);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef(initialContent);
  const savedRef = useRef(initialContent);
  const hashRef = useRef(initialHash);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePathRef = useRef(path);
  const notifiedPathRef = useRef(path);
  const statusRef = useRef<SaveStatus>('saved');
  statusRef.current = status;
  const cbRef = useRef({ onSaved, onConflict, onError, save });
  cbRef.current = { onSaved, onConflict, onError, save };

  /** Saves pending edits. Resolves true when nothing is left unsaved, false when the save failed. */
  const flush = useCallback((): Promise<boolean> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    let ok = true;
    chainRef.current = chainRef.current.then(async () => {
      while (textRef.current !== savedRef.current) {
        const content = textRef.current;
        const target = activePathRef.current;
        setStatus('saving');
        try {
          const r = await cbRef.current.save(target, content, hashRef.current);
          if (r.status === 'conflict') {
            activePathRef.current = r.conflictPath;
            hashRef.current = await sha256(content);
          } else {
            hashRef.current = r.hash;
            cbRef.current.onSaved(target, content, r.hash);
          }
          savedRef.current = content;
          setError(null);
        } catch (e) {
          ok = false;
          setError(isQuotaError(e) ? 'storage is full' : e instanceof Error ? e.message : String(e));
          setStatus('error');
          cbRef.current.onError?.(path, e, textRef.current);
          return;
        }
      }
      if (activePathRef.current !== notifiedPathRef.current) {
        notifiedPathRef.current = activePathRef.current;
        cbRef.current.onConflict(path, activePathRef.current, savedRef.current);
      }
      setStatus('saved');
    });
    return chainRef.current.then(() => ok);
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

  // After a failed save (e.g. storage full), retry when a storage check reports room again.
  useEffect(() => {
    const retry = () => {
      if (statusRef.current === 'error') void flush();
    };
    window.addEventListener(STORAGE_OK_EVENT, retry);
    return () => window.removeEventListener(STORAGE_OK_EVENT, retry);
  }, [flush]);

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
