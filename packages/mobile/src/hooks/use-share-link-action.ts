import { useCallback } from 'react';
import type { ShareLinkOptions } from '../lib/share-link';
import { hapticSelection } from '../lib/haptics';
import { prewarmShareCaches } from '../lib/share-prewarm';
import { useHighlightShare, type HighlightTarget } from './use-highlight-share';
import { useShortShareLink } from './use-short-share-link';
import { useToast } from '../providers/toast-provider';

export type ShareLinkActionOptions = {
  /** A loading or unavailable link cannot be shared. */
  url: string | null;
  /** Invites keep full links. The board sheet supplies its own visibility-checked link. */
  shorten?: boolean;
  highlight?: HighlightTarget;
  message: string;
  copiedMessage: string;
  errorMessage: string;
  /** A share is tracked as an intent, before the recipient is chosen. */
  onShare?: () => void;
  onComplete?: ShareLinkOptions['onComplete'];
  prewarmOgImageUrl?: string | null;
  /**
   * Runs first, after the tap's haptic: the sheet opens only if it resolves
   * true. Share on the owner's private playlist makes it public here (#8387).
   * `onShare` fires only once it has.
   */
  prepare?: () => Promise<boolean>;
};

/** The same share action for native bar items, icon buttons and sheet buttons. */
export function useShareLinkAction({
  url,
  shorten = true,
  highlight,
  message,
  copiedMessage,
  errorMessage,
  onShare,
  onComplete,
  prewarmOgImageUrl,
  prepare,
}: ShareLinkActionOptions): () => void {
  const openHighlight = useHighlightShare();
  const shareLink = useShortShareLink(shorten && !prepare ? url : null);
  const { showToast } = useToast();
  return useCallback(() => {
    if (!url) {
      return;
    }
    hapticSelection();
    const share = async () => {
      onShare?.();
      if (highlight && openHighlight && (await openHighlight({ target: highlight, url })) !== 'more') {
        return;
      }
      // Start the render without delaying the share sheet or the browser's tap permission.
      if (prewarmOgImageUrl) {
        void prewarmShareCaches(url, prewarmOgImageUrl);
      }
      void shareLink({ url, message, onComplete }, shorten).then(
        (result) => {
          if (result === 'copied') {
            showToast(copiedMessage, 'success');
          }
        },
        () => showToast(errorMessage, 'error'),
      );
    };
    if (!prepare) {
      void share();
      return;
    }
    // The preparer reports its own failures; false just means no sheet.
    void prepare().then((ready) => {
      if (ready) {
        void share();
      }
    });
  }, [
    url,
    shorten,
    shareLink,
    message,
    copiedMessage,
    errorMessage,
    onShare,
    onComplete,
    prewarmOgImageUrl,
    prepare,
    showToast,
    openHighlight,
    highlight,
  ]);
}
