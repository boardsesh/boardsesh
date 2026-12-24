import { useHighlightShare } from './use-highlight-share';
import { useShortShareLink } from './use-short-share-link';
import { useCallback } from 'react';
import { Share } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useToast } from '../providers/toast-provider';
import { buildReadableClimbViewPath } from '@boardsesh/play-view/readable-url-utils';
import type { Climb } from '@boardsesh/shared-schema';
import { climbReelCaption, climbShareTarget } from '../lib/climb-share-target';
import { CLIMB_SHARE_BASE_URL } from '../lib/env';
import { buildOgImageUrl, prewarmShareCaches } from '../lib/share-prewarm';
import { buildSprayClimbSharePath, sprayWallVisibility, type SprayWallVisibility } from '../lib/spray/spray-share';
import { getSprayWall } from '../lib/spray/spray-wall-registry';

type ShareClimbArgs = {
  climb: Climb | null;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  mirrored?: boolean;
};

type ShareTarget = { path: string | null; sprayVisibility: SprayWallVisibility | null };

/**
 * Where a share points.
 *
 * A catalogue board shares its readable config-tuple URL. A spray wall has none
 * that www can render, so it shares `/b/{slug}/...`, read off the registered
 * wall at tap time — the play drawer is drawing that wall, so the registry holds
 * it. A private wall, or one the registry does not hold, has no link to give and
 * the share carries the climb name alone rather than a URL that 404s.
 */
function resolveShareTarget(
  climb: Climb,
  { boardName, layoutId, sizeId, setIds, angle }: Omit<ShareClimbArgs, 'climb'>,
): ShareTarget {
  if (boardName !== 'spray') {
    return {
      path: buildReadableClimbViewPath({
        boardName,
        layoutId,
        sizeId,
        setIds,
        angle,
        climbUuid: climb.uuid,
        climbName: climb.name,
      }),
      sprayVisibility: null,
    };
  }

  const wall = getSprayWall(layoutId);
  if (!wall?.share) {
    return { path: null, sprayVisibility: null };
  }
  return {
    path: buildSprayClimbSharePath({
      slug: wall.share.slug,
      // The wall's own angle when it has one: a wall does not adjust, and a
      // route param can carry a stale angle from a deep link.
      angle: wall.angle ?? angle,
      climbUuid: climb.uuid,
      climbName: climb.name,
      wallUuid: wall.wallUuid,
      isPublic: wall.share.isPublic,
      isUnlisted: wall.share.isUnlisted,
    }),
    sprayVisibility: sprayWallVisibility(wall.share),
  };
}

export function useShareClimb({ climb, boardName, layoutId, sizeId, setIds, angle, mirrored }: ShareClimbArgs) {
  const { t } = useTranslation('session');
  const openHighlight = useHighlightShare();
  const { showToast } = useToast();
  // Re-read the registry at tap time even if web prepared a code earlier.
  const getTarget = useCallback(() => {
    const board = { boardName, layoutId, sizeId, setIds, angle };
    const share = climb && climbShareTarget(climb, board, mirrored);
    if (!climb || !share) {
      return null;
    }
    const { path, sprayVisibility } = resolveShareTarget(climb, board);
    const url = path ? `${CLIMB_SHARE_BASE_URL}${path}` : null;
    const isPublic = !climb.is_hidden && (sprayVisibility === null || sprayVisibility === 'public');
    return { climb, board, url, isPublic, sprayVisibility, highlight: share.highlight };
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
        reelCaption: climbReelCaption(target.climb, board),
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
