import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { toBoardName } from '@boardsesh/board-config';
import { getProductSize } from '@boardsesh/board-constants';
import { ArtRow } from '../ArtRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ART_SLOTS } from '../art-slot';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import {
  markNewBenchmarksSeen,
  readNewBenchmarksSeenAt,
  useNewBenchmarksSeenVersion,
} from '../../lib/new-benchmarks-seen';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { HomeSectionFrame } from './HomeSectionFrame';
import { buildNewBenchmarksShelf, type NewBenchmarkRow } from './new-benchmarks-shelf';
import { useNewBenchmarkShelves } from './use-new-benchmark-shelves';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const THUMBNAIL_SIZE = ART_SLOTS.large;
const MARKED_DATE_OPTIONS: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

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
 * docs/data/new-benchmarks.md). See all opens the board's generated playlist
 * and hides the shelf until something newer lands.
 *
 * Draws nothing while signed out, while loading, with no new climb, and once
 * seen: never an empty box.
 */
export const HomeNewBenchmarksSection = memo(function HomeNewBenchmarksSection({
  boardUuid,
  enabled,
}: HomeNewBenchmarksSectionProps) {
  const { t, i18n } = useTranslation('feed');
  const { systemColors } = useTheme();
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const { shelves, viewerId } = useNewBenchmarkShelves(boardUuid, enabled);
  const seenVersion = useNewBenchmarksSeenVersion();
  const model = useMemo(
    () =>
      viewerId === undefined
        ? null
        : buildNewBenchmarksShelf(shelves, (fitKey) => readNewBenchmarksSeenAt(viewerId, fitKey)),
    // `seenVersion` re-reads the seen marks after See all writes one.
    [shelves, viewerId, seenVersion],
  );
  const markedDateFormat = useMemo(() => getCachedDateTimeFormat(i18n.language, MARKED_DATE_OPTIONS), [i18n.language]);

  const openClimb = useCallback(
    (row: NewBenchmarkRow) => {
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'newBenchmarks', target: 'climb' });
      // At the angle it became a benchmark, on the board's own size and sets.
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid: row.entry.climb.uuid,
          boardType: row.board.boardType,
          layoutId: row.board.layoutId,
          angle: row.entry.angle,
          sizeId: row.board.sizeId,
          setIds: row.board.setIds.join(','),
        },
        { openPlayDrawer, router },
      );
    },
    [openPlayDrawer, router],
  );

  const seeAllPlaylistUuid = model?.seeAllPlaylistUuid ?? null;
  const fitKeys = model?.fitKeys;
  const openAll = useCallback(() => {
    if (!seeAllPlaylistUuid || !viewerId || !fitKeys) return;
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'newBenchmarks', target: 'all' });
    markNewBenchmarksSeen(viewerId, fitKeys);
    // With its anchor, as the other shelves open a Discover list.
    router.push(
      { pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: seeAllPlaylistUuid } },
      { withAnchor: true },
    );
  }, [seeAllPlaylistUuid, viewerId, fitKeys, router]);

  if (!model) return null;
  const captionBoardName = model.captionBoard ? toBoardName(model.captionBoard.boardType) : null;
  const sizeName =
    model.captionBoard && captionBoardName
      ? (getProductSize(captionBoardName, model.captionBoard.sizeId)?.name ?? null)
      : null;
  const caption = sizeName
    ? t('mobile.home.sections.newBenchmarks.caption', { count: model.totalNew, size: sizeName })
    : t('mobile.home.sections.newBenchmarks.captionBoards', { count: model.totalNew });
  const seeAllLabel = t('mobile.home.sections.newBenchmarks.seeAll', { count: model.totalNew });
  const title =
    model.titleKind === 'verified'
      ? t('mobile.home.sections.newBenchmarks.titleVerified')
      : model.titleKind === 'benchmark'
        ? t('mobile.home.sections.newBenchmarks.titleBenchmarks')
        : t('mobile.home.sections.newBenchmarks.titleMixed');

  return (
    <HomeSectionFrame title={title} caption={caption} testID="home-section-new-benchmarks">
      <InsetGroupedList separatorInset="large">
        {model.rows.map((row) => (
          <NewBenchmarkClimbRow
            key={row.key}
            row={row}
            markedDate={markedDateFormat.format(new Date(row.entry.markedAt))}
            onOpen={openClimb}
          />
        ))}
        {seeAllPlaylistUuid ? (
          <PressableSurface
            onPress={openAll}
            feedback="opacity"
            rippleColor={systemColors.label as string}
            accessibilityRole="button"
            accessibilityLabel={seeAllLabel}
            style={insetGroupedRowStyles.row}
            testID="home-new-benchmarks-all"
          >
            <View style={styles.seeAllLeading}>
              <Icon name="queue" size={20} color={systemColors.secondaryLabel} />
            </View>
            <Text variant="body" color={systemColors.label} style={insetGroupedRowStyles.text}>
              {seeAllLabel}
            </Text>
            <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
          </PressableSurface>
        ) : null}
      </InsetGroupedList>
    </HomeSectionFrame>
  );
});

const NewBenchmarkClimbRow = memo(function NewBenchmarkClimbRow({
  row,
  markedDate,
  onOpen,
}: {
  row: NewBenchmarkRow;
  markedDate: string;
  onOpen: (row: NewBenchmarkRow) => void;
}) {
  const { t } = useTranslation('feed');
  const { systemColors } = useTheme();
  const { formatGrade } = useGradeFormat();
  const { entry, board } = row;
  const { climb } = entry;
  const boardName = toBoardName(board.boardType);
  const handlePress = useCallback(() => onOpen(row), [onOpen, row]);
  const placeholderStyle = useMemo(
    () => [styles.placeholder, { backgroundColor: systemColors.tertiaryFill }],
    [systemColors.tertiaryFill],
  );
  const setIds = useMemo(() => board.setIds.join(','), [board.setIds]);
  const thumbnail = useMemo(
    () =>
      climb.frames && boardName ? (
        <ClimbListThumbnail
          climbUuid={climb.uuid}
          frames={climb.frames}
          boardName={boardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={setIds}
          size={THUMBNAIL_SIZE}
        />
      ) : (
        <View style={placeholderStyle} />
      ),
    [climb.frames, climb.uuid, boardName, board.layoutId, board.sizeId, setIds, placeholderStyle],
  );

  const eyebrow =
    row.benchmarkTerm === 'verified'
      ? t('mobile.home.sections.newBenchmarks.eyebrowVerified', { date: markedDate })
      : t('mobile.home.sections.newBenchmarks.eyebrowBenchmark', { date: markedDate });
  // The grade leads, so a long line cuts the setter, never the grade.
  const subtitle = [formatGrade(climb.difficulty, board.boardType), `${entry.angle}°`, climb.setter_username || null]
    .filter((part): part is string => !!part)
    .join(' · ');
  return (
    <ArtRow
      art={thumbnail}
      artSize="large"
      eyebrow={eyebrow}
      title={climb.name}
      subtitle={subtitle}
      accessory="chevron"
      onPress={handlePress}
      accessibilityLabel={`${climb.name}, ${eyebrow}, ${subtitle}`}
      testID={`home-new-benchmark-${climb.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  placeholder: {
    width: ART_SLOTS.large.width,
    height: ART_SLOTS.large.height,
    borderRadius: borderRadius.sm,
  },
  seeAllLeading: {
    width: ART_SLOTS.large.width,
    flexShrink: 0,
    alignItems: 'center',
  },
});
