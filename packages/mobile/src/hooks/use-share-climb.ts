import { useHighlightShare } from './use-highlight-share';
import { useShortShareLink } from './use-short-share-link';
import { useCallback } from 'react';
import { Share } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useToast } from '../providers/toast-provider';
import type { Climb } from '@boardsesh/shared-schema';
import { climbShareLink } from '../lib/climb-share-link';
import { buildOgImageUrl, prewarmShareCaches } from '../lib/share-prewarm';

type ShareClimbArgs = {
  climb: Climb | null;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  mirrored?: boolean;
};

export function useShareClimb({ climb, boardName, layoutId, sizeId, setIds, angle, mirrored }: ShareClimbArgs) {
  const { t } = useTranslation('session');
  const openHighlight = useHighlightShare();
  const { showToast } = useToast();
  // Re-read the registry at tap time even if web prepared a code earlier.
  const getTarget = useCallback(() => {
    const board = { boardName, layoutId, sizeId, setIds, angle };
    const link = climb && climbShareLink(climb, board, mirrored);
    return climb && link ? { climb, board, ...link } : null;
  }, [climb, boardName, layoutId, sizeId, setIds, angle, mirrored]);
  const webTarget = useCallback(() => {
    const target = getTarget();
    return target?.isPublic ? target.url : null;
  }, [getTarget]);
  const shareLink = useShortShareLink(webTarget);
  return useCallback(async () => {
    const target = getTarget();
    if (!target) {
      return;
    }
    const { url, highlight, sprayVisibility, isPublic, board } = target;
    if (!url) {
      await Share.share({ message: target.climb.name });
      return;
    }
    if (openHighlight && highlight) {
      const outcome = await openHighlight({
        target: highlight,
        climbFrames: target.climb.frames,
        url,
      });
      if (outcome !== 'more') {
        return;
      }
    }
    const fallbackOgImageUrl = buildOgImageUrl({ ...board, frames: target.climb.frames, sprayVisibility });
    void prewarmShareCaches(url, fallbackOgImageUrl);

    const result = await shareLink({ url, message: target.climb.name }, isPublic);
    if (result === 'copied') {
      showToast(t('detail.shareSuccess'), 'success');
    }
  }, [getTarget, showToast, t, openHighlight, shareLink]);
}
