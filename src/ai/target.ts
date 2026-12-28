import { ShareNeedsTapError } from '../backup/deliver';

export type ShareOutcome = 'shared' | 'cancelled';

/**
 * Where a finished message goes. Today the only target is the hand-off: the iPad Share sheet (the user picks an
 * AI app), the clipboard, or a new tab with the AI's site (see assistants.ts). ATLAS itself sends nothing over the
 * network. A later target that calls an AI with the user's own API key would implement this same interface.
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
