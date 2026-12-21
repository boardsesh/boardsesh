import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import { useCompPlaylistClimbs, type CompClimbSource } from '../../lib/comps/use-comp-playlists';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { ArtRow } from '../ArtRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { EmptyState } from '../EmptyState';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { ART_SLOTS } from '../art-slot';
import { CompFootnote } from './CompFormParts';
import { CompSetupScreenState } from './CompSetupScreenState';
import { useCompBoard, type CompBoard } from './use-comp-board';
import { useCompSetupScreen } from './use-comp-setup-screen';

const THUMBNAIL_SIZE = ART_SLOTS.large;

/**
 * Climbs already on the ladder are filtered out after each page loads, so a
 * page can leave only a few rows and the list's end-reached never fires again.
 * Below this many rows the next page loads by itself, one page per answer.
 */
const MIN_ROWS_BEFORE_SCROLL = 12;

type SpareItem = { climb: Climb; position: GroupedCellPosition };

const keyExtractor = (item: SpareItem) => item.climb.uuid;

/**
 * One playlist's climbs, to pick a spare for a climb on the ladder. Climbs
 * already on the ladder are left out: the server refuses them.
 */
export default function CompSpareScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const header = <Stack.Screen options={{ ...screenOptions, title: t('spare.title'), headerShown: true }} />;
  if (!screen.category || !screen.setup) {
    return (
      <>
        {header}
        <CompSetupScreenState
          loading={screen.enabled && screen.query.isLoading}
          failed={screen.query.isError}
          onRetry={() => void screen.query.refetch()}
        />
      </>
    );
  }
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {header}
      <SparePicker screen={screen} />
    </View>
  );
}

function SparePicker({ screen }: { screen: ReturnType<typeof useCompSetupScreen> }) {
  const { t } = useTranslation('comps');
  const { setup, category, params, actions, router, reportError, clearError, errorMessage } = screen;
  const { run: runAction } = actions;
  const board = useCompBoard(setup);
  const bottomChrome = useBottomChromeMetrics();
  const [adding, setAdding] = useState(false);
  const source = useMemo<CompClimbSource | null>(
    () =>
      board && setup && category
        ? {
            boardType: setup.boardType,
            layoutId: board.layoutId,
            sizeId: board.sizeId,
            setIds: board.setIds,
            angle: category.angle,
          }
        : null,
    [board, setup, category],
  );
  const climbsQuery = useCompPlaylistClimbs(params.playlistUuid ?? null, source);
  const onLadder = useMemo(() => new Set(category?.rungs.map((rung) => rung.climbUuid) ?? []), [category]);
  const items = useMemo(() => {
    const climbs = (climbsQuery.data?.pages ?? [])
      .flatMap((page) => page.climbs)
      .filter((climb) => !onLadder.has(climb.uuid));
    return climbs.map((climb, index) => ({ climb, position: groupedCellPosition(index, climbs.length) }));
  }, [climbsQuery.data, onLadder]);
  const target = category?.rungs.find((rung) => rung.uuid === params.rungUuid) ?? null;

  const pick = useCallback(
    async (climb: Climb) => {
      if (!target || adding) {
        return;
      }
      hapticSelection();
      setAdding(true);
      clearError();
      try {
        await runAction('addCompSpareRung', { input: { rungUuid: target.uuid, climbUuid: climb.uuid } });
        // Back past the playlist list to the ladder.
        router.dismiss(2);
      } catch (error) {
        reportError(error);
        setAdding(false);
      }
    },
    [target, adding, clearError, runAction, router, reportError],
  );

  const renderItem = useCallback(
    ({ item }: { item: SpareItem }) => (
      <InsetGroupedCell position={item.position} separatorInset="large">
        <SpareClimbRow climb={item.climb} board={board} onPick={pick} />
      </InsetGroupedCell>
    ),
    [board, pick],
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = climbsQuery;
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (items.length < MIN_ROWS_BEFORE_SCROLL && hasNextPage && !isFetchingNextPage && !climbsQuery.isError) {
      void fetchNextPage();
    }
  }, [items.length, hasNextPage, isFetchingNextPage, fetchNextPage, climbsQuery.isError]);

  const listHeader = (
    <View style={styles.header}>
      <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-spare" />
      <CompFootnote>
        {target
          ? t('spare.hint', { position: target.position, name: target.climbName ?? t('ladder.missingClimb') })
          : ''}
      </CompFootnote>
    </View>
  );
  const empty = climbsQuery.isLoading ? (
    <ActivityIndicator accessibilityLabel={t('states.loading')} />
  ) : (
    <View style={styles.gutter}>
      <EmptyState
        size="section"
        icon="playlist"
        title={climbsQuery.isError ? t('spare.loadError') : t('spare.emptyTitle')}
        body={climbsQuery.isError ? undefined : t('spare.emptyBody')}
      />
    </View>
  );

  return (
    <FlashList
      data={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      onEndReached={onEndReached}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={empty}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingTop: spacing[4], paddingBottom: bottomChrome.scrollBottomPadding + spacing[4] }}
      testID="comp-spare-list"
    />
  );
}

const SpareClimbRow = memo(function SpareClimbRow({
  climb,
  board,
  onPick,
}: {
  climb: Climb;
  board: CompBoard | null;
  onPick: (climb: Climb) => void;
}) {
  const { systemColors } = useTheme();
  const { formatGrade } = useGradeFormat();
  const handlePress = useCallback(() => onPick(climb), [onPick, climb]);
  const art = useMemo(
    () =>
      climb.frames && board ? (
        <ClimbListThumbnail
          climbUuid={climb.uuid}
          frames={climb.frames}
          boardName={board.boardName}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={board.setIds}
          size={THUMBNAIL_SIZE}
        />
      ) : (
        <View style={[styles.placeholder, { backgroundColor: systemColors.tertiaryFill }]} />
      ),
    [climb.frames, climb.uuid, board, systemColors.tertiaryFill],
  );
  const subtitle = [formatGrade(climb.difficulty, board?.boardName), climb.setter_username]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
  return (
    <ArtRow
      art={art}
      artSize="large"
      title={climb.name}
      subtitle={subtitle || undefined}
      onPress={handlePress}
      testID={`comp-spare-climb-${climb.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
  gutter: { paddingHorizontal: spacing[4] },
  placeholder: {
    width: ART_SLOTS.large.width,
    height: ART_SLOTS.large.height,
    borderRadius: borderRadius.sm,
  },
});
