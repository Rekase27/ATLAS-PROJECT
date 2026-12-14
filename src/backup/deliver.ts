/** The browser refused to open the Share sheet (the tap that started it is too long ago); ask for a fresh tap. */
export class ShareNeedsTapError extends Error {
  constructor() {
    super('The Share sheet needs a fresh tap.');
    this.name = 'ShareNeedsTapError';
  }
}

/**
 * Hands a finished file to the user: the iPad Share sheet ("Save to Files") when the browser can share
 * files, otherwise a regular download. Not verified on a real iPad yet.
 */
export async function deliverFile(bytes: Uint8Array, fileName: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = new Blob([bytes as BlobPart], { type: 'application/zip' });
  const file = new File([blob], fileName, { type: 'application/zip' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: fileName });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      if (e instanceof DOMException && e.name === 'NotAllowedError') throw new ShareNeedsTapError();
      throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
