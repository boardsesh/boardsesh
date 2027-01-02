import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { WeekOnBoardClimbResult, WeekOnBoardListResult } from '@boardsesh/graphql/operations/week-on-board';
import { toBoardName } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useDisplayGrade } from '../../../hooks/use-display-grade';
import { track } from '../../../lib/analytics';
import { toSchemaClimb } from '../../../lib/climb-types';
import { hapticLight } from '../../../lib/haptics';
import { openClimbInPlayDrawer } from '../../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../../lib/smart-playlists';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { spacing } from '../../../theme/tokens';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { SHELF_HEADER_CONTENT_GAP, ShelfSection } from '../../ShelfHeader';
import { Text } from '../../Text';
import { TextAction } from '../../TextAction';
import { ClimbTile } from '../cards/ClimbTile';
import { GradeCoverCard } from '../cards/GradeCoverCard';
import type { HomeCardClimb } from '../cards/home-card-climb';
import { HomeCardShelf } from '../cards/HomeCardShelf';
import { boardWeekReason, boardWeekTagLabel } from './board-week-reason';
import { useBoardWeek, type BoardWeek } from './use-board-week';

export type BoardWeekListKind = 'trending' | 'new';

const LISTS = {
  trending: { playlist: 'RECOMMENDED_TRENDING', climbTarget: 'trendingClimb', allTarget: 'trendingAll' },
  new: { playlist: 'RECOMMENDED_FRESH', climbTarget: 'newClimb', allTarget: 'newAll' },
} as const;

/**
 * "This week on your {board}" (#8257): what is rising and what is new on the board on Jump back
 * in's card: Trending as covers in their grade's colour, New as two rows of tiles. Draws nothing until there is a
 * climb to show.
 */
export const HomeBoardWeekSection = memo(function HomeBoardWeekSection() {
  const week = useBoardWeek();
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const board = week?.board;

  const openClimb = useCallback(
    (kind: BoardWeekListKind, { climb, reason }: WeekOnBoardClimbResult) => {
      if (!board) {
        return;
      }
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'boardWeek', target: LISTS[kind].climbTarget });
      const { boardType: boardName, layoutId, sizeId, setIds, angle } = board;
      // It opens at the angle of their board; the grade stays the one of the angle it was read at.
      const opened = { ...climb, angle, statsAngle: climb.statsAngle ?? reason.topAngle };
      openClimbInPlayDrawer(
        {
          kind: 'climb',
          climb: toSchemaClimb(opened),
          boardConfig: { boardName, layoutId, sizeId, setIds, angle },
        },
        { openPlayDrawer, router },
      );
    },
    [board, openPlayDrawer, router],
  );
  const openAll = useCallback(
    (kind: BoardWeekListKind) => {
      if (!board) {
        return;
      }
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'boardWeek', target: LISTS[kind].allTarget });
      const { uuid: boardUuid, sizeId, angle } = board;
      // With its anchor, as the playlists shelf opens a smart playlist.
      router.push(smartPlaylistHref(LISTS[kind].playlist, 'home', { boardUuid, sizeId, angle }), { withAnchor: true });
    },
    [board, router],
  );

  return week ? <HomeBoardWeekSectionView week={week} onOpenClimb={openClimb} onOpenAll={openAll} /> : null;
});

type ViewProps = {
  week: BoardWeek;
  onOpenClimb: (kind: BoardWeekListKind, row: WeekOnBoardClimbResult) => void;
  onOpenAll: (kind: BoardWeekListKind) => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** Its drawing, for Home and for stories. */
export const HomeBoardWeekSectionView = memo(function HomeBoardWeekSectionView({
  week,
  onOpenClimb,
  onOpenAll,
  Thumbnail,
}: ViewProps) {
  const { t } = useTranslation('feed');
  const { board, trending } = week;
  const shared = { board, onOpenClimb, onOpenAll, Thumbnail };
  return (
    <ShelfSection
      title={t('mobile.home.sections.boardWeek.title', { board: boardTypeLabel(board.boardType) })}
      testID="home-section-board-week"
    >
      <View style={styles.lists}>
        {trending.climbs.length > 0 ? <BoardWeekList kind="trending" list={trending} {...shared} /> : null}
        {week.new.climbs.length > 0 ? <BoardWeekList kind="new" list={week.new} {...shared} /> : null}
      </View>
    </ShelfSection>
  );
});

type ListProps = Omit<ViewProps, 'week'> & {
  kind: BoardWeekListKind;
  list: WeekOnBoardListResult;
  board: UserBoard;
};

const BoardWeekList = memo(function BoardWeekList({ kind, list, board, onOpenClimb, onOpenAll, Thumbnail }: ListProps) {
  const { t } = useTranslation('feed');
  const name =
    kind === 'trending' ? t('mobile.home.sections.boardWeek.trending') : t('mobile.home.sections.boardWeek.new');
  const openAll = useCallback(() => onOpenAll(kind), [onOpenAll, kind]);
  const cards = useBoardWeekCards(list, board);
  const openAt = useCallback(
    (position: number) => {
      const row = list.climbs[position];
      if (row) {
        onOpenClimb(kind, row);
      }
    },
    [list.climbs, onOpenClimb, kind],
  );
  const renderCard = useCallback(
    (
      { climb, grade, gradeColor, angle, isOtherAngle, line, accessibilityLabel, testID }: BoardWeekCard,
      position: number,
    ) => {
      const shared = { climb, grade, gradeColor, accessibilityLabel, testID, position, onOpen: openAt, Thumbnail };
      return kind === 'trending' ? (
        <GradeCoverCard {...shared} angle={angle} line={line} />
      ) : (
        <ClimbTile {...shared} angle={isOtherAngle ? angle : null} />
      );
    },
    [kind, openAt, Thumbnail],
  );
  return (
    <View style={styles.list} testID={`home-board-week-${kind}`}>
      <View style={styles.listHeader}>
        <Text variant="headline" tone="secondary" accessibilityRole="header" style={styles.listName}>
          {name}
        </Text>
        <TextAction
          label={t('mobile.home.sections.boardWeek.seeAll')}
          accessibilityLabel={t('mobile.home.sections.boardWeek.seeAllList', { list: name })}
          onPress={openAll}
          chevron
          reach="up"
          testID={`home-board-week-${kind}-all`}
        />
      </View>
      <HomeCardShelf items={cards} keyOf={keyOfCard} renderCard={renderCard} rows={kind === 'new' ? 2 : 1} />
    </View>
  );
});

type BoardWeekCard = {
  climb: HomeCardClimb;
  grade: string | null;
  gradeColor?: string;
  /** The angle the grade is from. */
  angle: string;
  /** That is not the angle the climb opens at. */
  isOtherAngle: boolean;
  line: string;
  accessibilityLabel: string;
  testID: string;
};
const keyOfCard = ({ climb }: BoardWeekCard) => climb.climbUuid;

function useBoardWeekCards({ climbs, step }: WeekOnBoardListResult, board: UserBoard): BoardWeekCard[] {
  const { t } = useTranslation('feed');
  const { t: tClimbs } = useTranslation('climbs');
  const { resolveGrade } = useDisplayGrade();
  return useMemo(() => {
    const { boardType, layoutId, sizeId, setIds, angle } = board;
    const boardName = toBoardName(boardType);
    return climbs.map(({ climb, reason }) => {
      const { label, color } = resolveGrade(climb, boardType);
      // The grade can come from another angle than the one the climb opens at: `statsAngle` says
      // which, and it is not `topAngle` when the climb has stats at another angle only.
      const gradeAngle = climb.statsAngle ?? reason.topAngle;
      const isOtherAngle = gradeAngle !== angle;
      const gradeAt =
        label && isOtherAngle ? tClimbs('mobile.climbRow.setAngleMarker', { angle: gradeAngle }) : undefined;
      const { drawn, spoken } = boardWeekReason(reason, step, t);
      const tag = boardWeekTagLabel(reason.tag, t);
      return {
        climb: {
          climbUuid: climb.uuid,
          name: climb.name,
          frames: climb.frames,
          board: { boardName, layoutId, sizeId, setIds },
        },
        grade: label || null,
        gradeColor: color,
        angle: `${gradeAngle}°`,
        isOtherAngle,
        line: drawn,
        accessibilityLabel: [climb.name, label, gradeAt, ...spoken, tag].filter(Boolean).join(', '),
        testID: `home-board-week-climb-${climb.uuid}`,
      };
    });
  }, [climbs, step, board, resolveGrade, t, tClimbs]);
}

const styles = StyleSheet.create({
  lists: { gap: spacing[5] },
  list: { gap: SHELF_HEADER_CONTENT_GAP },
  // The action goes under the name where the two don't fit, as in a shelf's own header.
  listHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[3],
    paddingHorizontal: spacing[4],
  },
  listName: { flexGrow: 1 },
});
