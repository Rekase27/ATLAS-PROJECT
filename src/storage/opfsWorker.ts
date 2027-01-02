// Writes vault files with FileSystemSyncAccessHandle, for Safari versions where the main thread has OPFS but not
// FileSystemFileHandle.createWritable. Sync access handles exist only inside dedicated workers, hence this file.
// Messages: { id, vault, path, text } or { id, vault, path, bytes } → { id, ok: true } | { id, ok: false, error }.

interface WriteRequest {
  id: number;
  vault: string;
  path: string;
  text?: string;
  bytes?: Uint8Array;
}

interface SyncHandle {
  write(buffer: Uint8Array, options?: { at?: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

const encoder = new TextEncoder();
const scope = self as unknown as { onmessage: ((e: MessageEvent<WriteRequest>) => void) | null; postMessage(m: unknown): void };

scope.onmessage = async (e) => {
  const { id, vault, path, text, bytes: raw } = e.data;
  let handle: SyncHandle | null = null;
  try {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(vault, { create: true });
    const parts = path.split('/');
    for (const seg of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(seg, { create: true });
    const file = await dir.getFileHandle(parts[parts.length - 1]!, { create: true });
    handle = await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();
    const bytes = raw ?? encoder.encode(text ?? '');
    // Write over the old bytes first and cut the tail afterwards, so the file is never left empty mid-write.
    let written = 0;
    while (written < bytes.length) {
      const n = handle.write(bytes.subarray(written), { at: written });
      if (n <= 0) throw new DOMException('Write made no progress', 'QuotaExceededError');
      written += n;
    }
    handle.truncate(bytes.length);
    handle.flush();
    handle.close();
    handle = null;
    scope.postMessage({ id, ok: true });
  } catch (err) {
    scope.postMessage({ id, ok: false, name: err instanceof Error ? err.name : "Error", error: err instanceof Error ? err.message : String(err) });
  } finally {
    try { handle?.close(); } catch { /* already closing */ }
  }
};
