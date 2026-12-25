import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { toBoardName } from '@boardsesh/board-config';
import { getProductSize } from '@boardsesh/board-constants';
import { InsetGroupedList } from '../InsetGroupedList';
import { TextAction } from '../TextAction';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import {
  markNewBenchmarksSeen,
  readNewBenchmarksSeenAt,
  useNewBenchmarksSeenVersion,
} from '../../lib/new-benchmarks-seen';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { HomeSectionFrame } from './HomeSectionFrame';
import { HomeSeeAllRow } from './HomeSeeAllRow';
import { NewBenchmarkClimbRow, useOpenNewBenchmark } from './NewBenchmarkClimbRow';
import { buildNewBenchmarksShelf, NEW_BENCHMARKS_SHELF_ROWS } from './new-benchmarks-shelf';
import { newBenchmarksListHref } from './new-benchmarks-route';
import { useNewBenchmarkShelves } from './use-new-benchmark-shelves';

type HomeNewBenchmarksSectionProps = {
  /** Home's selected board in gym mode; null is every board the climber owns or follows (crew mode). */
  boardUuid: string | null;
  /** False until Home's scope has settled, so a cold start asks once. */
  enabled: boolean;
};

/**
 * "New Verified climbs" / "New benchmarks": climbs that became benchmarks in
 * the last 30 days on the climber's boards, that fit their size and sets and
 * that they have not sent, their grade range first (`newBenchmarksForMe`,
 * docs/data/new-benchmarks.md).
 *
 * When three rows do not hold everything, See all opens the same shelves in
 * full (`app/(tabs)/home/new-benchmarks.tsx`), which hides this shelf until
 * something newer lands. When they do, the header's Mark as seen hides it, so
 * a climber can always clear it.
 *
 * Draws nothing while signed out, while loading, with no new climb, and once
 * seen: never an empty box.
 */
export const HomeNewBenchmarksSection = memo(function HomeNewBenchmarksSection({
  boardUuid,
  enabled,
}: HomeNewBenchmarksSectionProps) {
  const { t } = useTranslation('feed');
  const router = useRouter();
  const { shelves, viewerId } = useNewBenchmarkShelves(boardUuid, enabled, NEW_BENCHMARKS_SHELF_ROWS);
  const seenVersion = useNewBenchmarksSeenVersion();
  const model = useMemo(
    () =>
      viewerId === undefined
        ? null
        : buildNewBenchmarksShelf(shelves, (fitKey) => readNewBenchmarksSeenAt(viewerId, fitKey)),
    // `seenVersion` re-reads the seen marks after See all or Mark as seen writes one.
    [shelves, viewerId, seenVersion],
  );
  const openClimb = useOpenNewBenchmark('home');

  const openAll = useCallback(() => {
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'newBenchmarks', target: 'all' });
    // The list marks the shelves it shows as seen once it has them on screen.
    router.push(newBenchmarksListHref(boardUuid));
  }, [boardUuid, router]);

  const fitKeys = model?.fitKeys;
  const markSeen = useCallback(() => {
    if (!viewerId || !fitKeys) {
      return;
    }
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'newBenchmarks', target: 'seen' });
    markNewBenchmarksSeen(viewerId, fitKeys);
  }, [viewerId, fitKeys]);

  if (!model) {
    return null;
  }
  const captionBoardName = model.captionBoard ? toBoardName(model.captionBoard.boardType) : null;
  const sizeName =
    model.captionBoard && captionBoardName
      ? (getProductSize(captionBoardName, model.captionBoard.sizeId)?.name ?? null)
      : null;
  const caption = sizeName
    ? t('mobile.home.sections.newBenchmarks.caption', { count: model.totalNew, size: sizeName })
    : t('mobile.home.sections.newBenchmarks.captionBoards', { count: model.totalNew });
  const resolveTitle = () => {
    if (model.titleKind === 'verified') {
      return t('mobile.home.sections.newBenchmarks.titleVerified');
    }
    if (model.titleKind === 'benchmark') {
      return t('mobile.home.sections.newBenchmarks.titleBenchmarks');
    }
    return t('mobile.home.sections.newBenchmarks.titleMixed');
  };
  const title = resolveTitle();

  return (
    <HomeSectionFrame
      title={title}
      caption={caption}
      trailing={
        model.showSeeAll ? undefined : (
          <TextAction
            label={t('mobile.home.sections.newBenchmarks.markSeen')}
            accessibilityLabel={t('mobile.home.sections.newBenchmarks.markSeenA11y')}
            onPress={markSeen}
            // Its content is 8pt below: the target leans up, away from it.
            reach="up"
            testID="home-new-benchmarks-mark-seen"
          />
        )
      }
      testID="home-section-new-benchmarks"
    >
      <InsetGroupedList separatorInset="large">
        {model.rows.map((row) => (
          <NewBenchmarkClimbRow
            key={row.key}
            row={row}
            onOpen={openClimb}
            testID={`home-new-benchmark-${row.entry.climb.uuid}`}
          />
        ))}
        {model.showSeeAll ? (
          <HomeSeeAllRow
            label={t('mobile.home.sections.newBenchmarks.seeAll', { count: model.totalNew })}
            onPress={openAll}
            testID="home-new-benchmarks-all"
          />
        ) : null}
      </InsetGroupedList>
    </HomeSectionFrame>
  );
});
