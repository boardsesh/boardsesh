import { useCallback } from 'react';
import { hapticSelection } from '../lib/haptics';
import { shareLink } from '../lib/share-link';
import { prewarmShareCaches } from '../lib/share-prewarm';
import { useToast } from '../providers/toast-provider';

export type ShareLinkActionOptions = {
  /** A loading or unavailable link cannot be shared. */
  url: string | null;
  message: string;
  copiedMessage: string;
  errorMessage: string;
  /** A share is tracked as an intent, before the recipient is chosen. */
  onShare?: () => void;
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
  message,
  copiedMessage,
  errorMessage,
  onShare,
  prewarmOgImageUrl,
  prepare,
}: ShareLinkActionOptions): () => void {
  const { showToast } = useToast();
  return useCallback(() => {
    if (!url) {
      return;
    }
    hapticSelection();
    const share = () => {
      onShare?.();
      // Start the render without delaying the share sheet or the browser's tap permission.
      if (prewarmOgImageUrl) {
        void prewarmShareCaches(url, prewarmOgImageUrl);
      }
      void shareLink({ url, message }).then(
        (result) => {
          if (result === 'copied') {
            showToast(copiedMessage, 'success');
          }
        },
        () => showToast(errorMessage, 'error'),
      );
    };
    if (!prepare) {
      share();
      return;
    }
    // The preparer reports its own failures; false just means no sheet.
    void prepare().then((ready) => {
      if (ready) {
        share();
      }
    });
  }, [url, message, copiedMessage, errorMessage, onShare, prewarmOgImageUrl, prepare, showToast]);
}
