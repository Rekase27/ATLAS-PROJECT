/** Which first step fixes a blocked vault: decided from the OPFS probe reason and where the page runs. */
export type StorageFix = 'update' | 'own-tab' | 'unblock';

export function storageFixKind(reason: string | undefined, inFrame: boolean): StorageFix {
  const r = reason ?? '';
  if (/getDirectory is unavailable|createWritable is unavailable/.test(r)) return 'update';
  if (inFrame) return 'own-tab';
  return 'unblock';
}

export function runningInFrame(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true; // a cross-origin parent refuses access: we are framed
  }
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPad / iPhone Safari (iPadOS reports itself as a Mac, so touch points tell them apart). */
export function isAppleTouchBrowser(): boolean {
  const ua = navigator.userAgent;
  const apple = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return apple && !isStandalone();
}

const INSTALL_KEY = 'atlas.installHint';

export function installHintDismissed(): boolean {
  try {
    return localStorage.getItem(INSTALL_KEY) === 'never';
  } catch {
    return false;
  }
}

export function dismissInstallHint(): void {
  try {
    localStorage.setItem(INSTALL_KEY, 'never');
  } catch {
    /* storage refused: the row returns next launch, which is harmless */
  }
}
