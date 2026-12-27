import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useClimbLaterStatus } from '../../../hooks/use-climb-later-saves';
import {
  isRailButtonOffered,
  RAIL_BUTTONS,
  videoRailStore,
  type OfferedRailButtons,
  type RailButtonId,
} from '../../../lib/video-rail';
import type { MoreSection } from '../../MoreForm.types';
import { useArrangedRows } from '../../section-layout/use-arranged-rows';
import { useCompareTriesOn } from '../../video-compare/use-compare-tries-on';
import { useClimbVideoAccess } from '../../video-post/use-climb-video-access';

/** Settings › Videos › Buttons beside a video: which ones are there, and in what order. `store` is another one in a story. */
export function useRailSection(
  { comments, compare, climbLater }: OfferedRailButtons,
  store = videoRailStore,
): MoreSection {
  const { t } = useTranslation('common');
  const names = useMemo<Record<RailButtonId, string>>(
    () => ({
      like: t('video:player.like'),
      comments: t('video:comments.title'),
      compare: t('video:compare.title'),
      climbLater: t('climbLater.title'),
      climb: t('video:settings.railClimb'),
    }),
    [t],
  );
  // A switch for a button that is on no video of theirs would do nothing.
  const isListed = useCallback(
    (id: RailButtonId) => isRailButtonOffered(id, { comments, compare, climbLater }),
    [comments, compare, climbLater],
  );
  const rows = useArrangedRows({
    store,
    spec: RAIL_BUTTONS,
    names,
    isListed,
    page: 'videos',
    name: 'railButton',
    restoreKey: 'restoreRailButtons',
    testID: 'rail-buttons',
  });
  return useMemo(
    () => ({ key: 'railButtons', title: t('video:settings.rail'), footer: t('video:settings.railFooter'), rows }),
    [t, rows],
  );
}

export function useRailSettings(): MoreSection {
  const { commentsOpen } = useClimbVideoAccess();
  const compare = useCompareTriesOn() === true;
  const climbLater = useClimbLaterStatus() === 'ready';
  return useRailSection({ comments: commentsOpen, compare, climbLater });
}
