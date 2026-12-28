import { memo, useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { BoardSummaryCard, type BoardSummaryGymLink } from '../boards/BoardSummaryCard';
import { boardGymLink } from '../gym-page/board-gym-link';
import { gymPageHref } from '../gym-page/gym-page-route';
import { useBoardShortcutNavigation } from '../../lib/boards/use-board-shortcut-navigation';
import { hapticLight } from '../../lib/haptics';
import { HomeSectionFrame } from './HomeSectionFrame';

/**
 * "Your board": the board you're on, to browse its climbs or change it. The
 * Session tab's card, reading the stored board, so it works with no signal.
 * A change comes back to Home; a first pick lands on Climbs. A board at a listed
 * gym adds "At {gym}", opening the gym's page; a stored board with no gym fields
 * (an older copy) just has no such row.
 */
export const HomeBoardSection = memo(function HomeBoardSection() {
  const { t } = useTranslation('common');
  const { t: tBoards } = useTranslation('boards');
  const router = useRouter();
  const { boardQuery, hasNoBoard, browseClimbs, openBoardSwitcher, retryBoard } =
    useBoardShortcutNavigation('/(tabs)/home');
  const activeBoard = boardQuery.data;
  const gym = boardGymLink(activeBoard);
  const gymUuid = gym?.gymUuid ?? null;
  const gymName = gym?.gymName ?? null;
  const openGym = useCallback(() => {
    if (gymUuid) {
      hapticLight();
      // Home is a tab on the root stack; a board picked on the gym page comes back here.
      router.push(gymPageHref(gymUuid, 'root', '/(tabs)/home'));
    }
  }, [gymUuid, router]);
  const gymLink = useMemo<BoardSummaryGymLink | null>(
    () =>
      gymName
        ? {
            label: tBoards('mobile.boardDetail.atGym', { gym: gymName }),
            accessibilityHint: tBoards('mobile.gyms.seeGym'),
            onPress: openGym,
          }
        : null,
    [gymName, openGym, tBoards],
  );
  return (
    <HomeSectionFrame title={t('mobile.settings.homeSections.sections.board')} testID="home-section-board">
      <BoardSummaryCard
        board={activeBoard}
        hasNoBoard={hasNoBoard}
        isRestoreError={!activeBoard && boardQuery.isError}
        onBrowseClimbs={browseClimbs}
        onChangeBoard={openBoardSwitcher}
        onRetry={retryBoard}
        gymLink={gymLink}
      />
    </HomeSectionFrame>
  );
});
