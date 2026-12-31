import { memo, useCallback, useMemo, type ComponentProps, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { WeekOnBoardClimbResult, WeekOnBoardListResult } from '@boardsesh/graphql/operations/week-on-board';
import type { BoardName, UserBoard } from '@boardsesh/shared-schema';
import { useDisplayGrade } from '../../../hooks/use-display-grade';
import { track } from '../../../lib/analytics';
import { toSchemaClimb } from '../../../lib/climb-types';
import { hapticLight } from '../../../lib/haptics';
import { openClimbInPlayDrawer } from '../../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../../lib/smart-playlists';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { spacing } from '../../../theme/tokens';
import { ArtRow } from '../../ArtRow';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { InsetGroupedList } from '../../InsetGroupedList';
import { StatusPill } from '../../StatusPill';
import { Text } from '../../Text';
import { ART_SLOTS } from '../../art-slot';
import { HomeSectionFrame } from '../HomeSectionFrame';
import { HomeSeeAllRow } from '../HomeSeeAllRow';
import { boardWeekReasonLines, boardWeekTagLabel } from './board-week-reason';
import { useBoardWeek, type BoardWeek } from './use-board-week';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const THUMBNAIL_SIZE = ART_SLOTS.large;
const ROWS = 3;

export type BoardWeekListKind = 'trending' | 'new';

const LISTS = {
  trending: { playlist: 'RECOMMENDED_TRENDING', climbTarget: 'trendingClimb', allTarget: 'trendingAll' },
  new: { playlist: 'RECOMMENDED_FRESH', climbTarget: 'newClimb', allTarget: 'newAll' },
} as const;

const climbKeyOf = ({ climb }: WeekOnBoardClimbResult) => climb.uuid;

/**
 * "This week on your {board}" (#8257): what is rising and what is new on the board on Jump back
 * in's card, three climbs each with why it is there. Draws nothing until there is a climb to show.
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

type ThumbnailComponent = ComponentType<ComponentProps<typeof ClimbListThumbnail>>;

type ViewProps = {
  week: BoardWeek;
  onOpenClimb: (kind: BoardWeekListKind, row: WeekOnBoardClimbResult) => void;
  onOpenAll: (kind: BoardWeekListKind) => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ThumbnailComponent;
};

/** Its drawing, for Home and for stories. */
export const HomeBoardWeekSectionView = memo(function HomeBoardWeekSectionView({
  week,
  onOpenClimb,
  onOpenAll,
  Thumbnail = ClimbListThumbnail,
}: ViewProps) {
  const { t } = useTranslation('feed');
  const { board, trending } = week;
  const shared = { board, onOpenClimb, onOpenAll, Thumbnail };
  return (
    <HomeSectionFrame
      title={t('mobile.home.sections.boardWeek.title', { board: boardTypeLabel(board.boardType) })}
      testID="home-section-board-week"
    >
      <View style={styles.lists}>
        {trending.climbs.length > 0 ? <BoardWeekList kind="trending" list={trending} {...shared} /> : null}
        {week.new.climbs.length > 0 ? <BoardWeekList kind="new" list={week.new} {...shared} /> : null}
      </View>
    </HomeSectionFrame>
  );
});

type ListProps = Omit<ViewProps, 'week' | 'Thumbnail'> & {
  kind: BoardWeekListKind;
  list: WeekOnBoardListResult;
  board: UserBoard;
  Thumbnail: ThumbnailComponent;
};

const BoardWeekList = memo(function BoardWeekList({ kind, list, board, onOpenClimb, onOpenAll, Thumbnail }: ListProps) {
  const { t } = useTranslation('feed');
  const name =
    kind === 'trending' ? t('mobile.home.sections.boardWeek.trending') : t('mobile.home.sections.boardWeek.new');
  const openAll = useCallback(() => onOpenAll(kind), [onOpenAll, kind]);
  return (
    <View style={styles.list} testID={`home-board-week-${kind}`}>
      <Text variant="subheadline" emphasized tone="secondary" accessibilityRole="header">
        {name}
      </Text>
      <InsetGroupedList separatorInset="large">
        {list.climbs.slice(0, ROWS).map((row) => (
          <BoardWeekRow
            key={climbKeyOf(row)}
            kind={kind}
            row={row}
            step={list.step}
            board={board}
            onOpen={onOpenClimb}
            Thumbnail={Thumbnail}
          />
        ))}
        <HomeSeeAllRow
          label={t('mobile.home.sections.boardWeek.seeAll')}
          accessibilityLabel={t('mobile.home.sections.boardWeek.seeAllList', { list: name })}
          onPress={openAll}
          testID={`home-board-week-${kind}-all`}
        />
      </InsetGroupedList>
    </View>
  );
});

const BoardWeekRow = memo(function BoardWeekRow({
  kind,
  row,
  step,
  board,
  onOpen,
  Thumbnail,
}: {
  kind: BoardWeekListKind;
  row: WeekOnBoardClimbResult;
  step: WeekOnBoardListResult['step'];
  board: UserBoard;
  onOpen: ViewProps['onOpenClimb'];
  Thumbnail: ThumbnailComponent;
}) {
  const { t } = useTranslation('feed');
  const { t: tClimbs } = useTranslation('climbs');
  const { resolveGrade } = useDisplayGrade();
  const { climb, reason } = row;
  const { boardType, layoutId, sizeId, setIds, angle } = board;
  const handlePress = useCallback(() => onOpen(kind, row), [onOpen, kind, row]);
  const thumbnail = useMemo(
    () => (
      <Thumbnail
        climbUuid={climb.uuid}
        frames={climb.frames}
        boardName={boardType as BoardName}
        layoutId={layoutId}
        sizeId={sizeId}
        setIds={setIds}
        size={THUMBNAIL_SIZE}
      />
    ),
    [Thumbnail, climb.uuid, climb.frames, boardType, layoutId, sizeId, setIds],
  );

  const label = resolveGrade(climb, boardType).label;
  // The grade can come from another angle than the one the climb opens at: `statsAngle` says
  // which, and it is not `topAngle` when the climb has stats at another angle only.
  const gradeAngle = climb.statsAngle ?? reason.topAngle;
  const grade =
    label && gradeAngle !== angle
      ? `${label} ${tClimbs('mobile.climbRow.setAngleMarker', { angle: gradeAngle })}`
      : label;
  const lines = boardWeekReasonLines(grade || null, reason, step, t);
  const tag = boardWeekTagLabel(reason.tag, t);
  const pill = useMemo(() => (tag ? <StatusPill label={tag} /> : undefined), [tag]);
  return (
    <ArtRow
      art={thumbnail}
      artSize="large"
      title={climb.name}
      status={pill}
      // No line limit: large text wraps, and the grade stays whole.
      subtitle={lines.join('\n')}
      accessory="chevron"
      onPress={handlePress}
      accessibilityLabel={[climb.name, ...lines, tag].filter(Boolean).join(', ')}
      testID={`home-board-week-climb-${climb.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  lists: { gap: spacing[4] },
  list: { gap: spacing[2] },
});
