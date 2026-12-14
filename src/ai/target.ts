import { ShareNeedsTapError } from '../backup/deliver';

export type ShareOutcome = 'shared' | 'cancelled';

/**
 * Where a finished message goes. Today the only target is the hand-off: the iPad Share sheet (the user picks the
 * Claude app) or the clipboard. ATLAS itself sends nothing over the network. A later target that calls Claude with
 * the user's own API key would implement this same interface and return Claude's reply directly.
 */
export interface AskTarget {
  readonly kind: 'handoff';
  canShare(): boolean;
  share(text: string): Promise<ShareOutcome>;
  copy(text: string): Promise<void>;
}

export const handoffTarget: AskTarget = {
  kind: 'handoff',
  canShare() {
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    return typeof nav.share === 'function' && (nav.canShare ? nav.canShare({ text: 'x' }) : true);
  },
  async share(text) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      if (e instanceof DOMException && e.name === 'NotAllowedError') throw new ShareNeedsTapError();
      throw e;
    }
  },
  async copy(text) {
    await navigator.clipboard.writeText(text);
  },
};
