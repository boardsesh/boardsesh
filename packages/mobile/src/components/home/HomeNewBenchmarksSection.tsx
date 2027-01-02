import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { toBoardName } from '@boardsesh/board-config';
import { getProductSize } from '@boardsesh/board-constants';
import { ShelfSection } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import {
  markNewBenchmarksSeen,
  readNewBenchmarksSeenAt,
  useNewBenchmarksSeenVersion,
} from '../../lib/new-benchmarks-seen';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import type { HomeCardClimb } from './cards/home-card-climb';
import { HomeCardShelf } from './cards/HomeCardShelf';
import { SmallCoverCard } from './cards/SmallCoverCard';
import { useNewBenchmarkWords, useOpenNewBenchmark } from './NewBenchmarkClimbRow';
import { buildNewBenchmarksShelf, NEW_BENCHMARKS_SHELF_ROWS, type NewBenchmarkRow } from './new-benchmarks-shelf';
import { useNewBenchmarkShelves } from './use-new-benchmark-shelves';

/** Where See all goes: pushed in Home's stack, so the tab bar stays and Back lands on Home. */
const NEW_BENCHMARKS_LIST_HREF = '/(tabs)/home/new-benchmarks';
const NO_ROWS: readonly NewBenchmarkRow[] = [];

/**
 * "New Verified climbs" / "New benchmarks": climbs that became benchmarks in
 * the last 30 days on the climber's boards, that fit their size and sets and
 * that they have not sent, their grade range first (`newBenchmarksForMe`,
 * docs/data/new-benchmarks.md).
 *
 * When ten cards do not hold everything, See all opens the same shelves in
 * full (`app/(tabs)/home/new-benchmarks.tsx`), which hides this shelf until
 * something newer lands. When they do, the header's Mark as seen hides it, so
 * a climber can always clear it.
 *
 * Draws nothing while signed out, while loading, with no new climb, and once
 * seen: never an empty box.
 */
export const HomeNewBenchmarksSection = memo(function HomeNewBenchmarksSection() {
  const { t } = useTranslation('feed');
  const router = useRouter();
  const { shelves, viewerId } = useNewBenchmarkShelves(true, NEW_BENCHMARKS_SHELF_ROWS);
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
    router.push(NEW_BENCHMARKS_LIST_HREF);
  }, [router]);

  const fitKeys = model?.fitKeys;
  const markSeen = useCallback(() => {
    if (!viewerId || !fitKeys) {
      return;
    }
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'newBenchmarks', target: 'seen' });
    markNewBenchmarksSeen(viewerId, fitKeys);
  }, [viewerId, fitKeys]);

  const rows = model?.rows ?? NO_ROWS;
  const cards = useNewBenchmarkCards(rows);
  const openAt = useCallback(
    (position: number) => {
      const row = rows[position];
      if (row) {
        openClimb(row);
      }
    },
    [rows, openClimb],
  );
  const renderCard = useCallback(
    ({ climb, grade, angle, accessibilityLabel, testID }: NewBenchmarkCard, position: number) => (
      <SmallCoverCard
        climb={climb}
        grade={grade}
        angle={angle}
        accessibilityLabel={accessibilityLabel}
        position={position}
        onOpen={openAt}
        testID={testID}
      />
    ),
    [openAt],
  );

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

  const seeAll = t('mobile.home.sections.newBenchmarks.seeAll', { count: model.totalNew });

  return (
    <ShelfSection
      title={title}
      // See all has the number already.
      caption={model.showSeeAll ? undefined : caption}
      action={
        model.showSeeAll
          ? {
              label: seeAll,
              onPress: openAll,
              accessibilityLabel: `${seeAll}, ${title}`,
              testID: 'home-new-benchmarks-all',
            }
          : undefined
      }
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
      <HomeCardShelf items={cards} keyOf={keyOfCard} renderCard={renderCard} />
    </ShelfSection>
  );
});

type NewBenchmarkCard = {
  key: string;
  climb: HomeCardClimb;
  grade: string | null;
  angle: string;
  accessibilityLabel: string;
  testID: string;
};
const keyOfCard = ({ key }: NewBenchmarkCard) => key;

function useNewBenchmarkCards(rows: readonly NewBenchmarkRow[]): NewBenchmarkCard[] {
  const wordsOf = useNewBenchmarkWords();
  return useMemo(
    () =>
      rows.map((row) => {
        const { uuid, name, frames } = row.entry.climb;
        const { grade, angle, spoken } = wordsOf(row);
        const { boardType, layoutId, sizeId, setIds } = row.board;
        return {
          key: row.key,
          climb: {
            climbUuid: uuid,
            name,
            frames: frames || null,
            board: { boardName: toBoardName(boardType), layoutId, sizeId, setIds: setIds.join(',') },
          },
          grade,
          angle,
          accessibilityLabel: spoken,
          testID: `home-new-benchmark-${uuid}`,
        };
      }),
    [rows, wordsOf],
  );
}
