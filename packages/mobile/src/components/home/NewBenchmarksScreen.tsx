import { memo, useCallback, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import { artRowTextStart } from '../art-slot';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { markNewBenchmarksSeen } from '../../lib/new-benchmarks-seen';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { NewBenchmarkClimbRow, useOpenNewBenchmark } from './NewBenchmarkClimbRow';
import {
  buildNewBenchmarksListItems,
  buildNewBenchmarksShelf,
  listedFitKeys,
  NEW_BENCHMARKS_LIST_PER_BOARD,
  type NewBenchmarkCardPosition,
  type NewBenchmarkRow,
  type NewBenchmarksListItem,
} from './new-benchmarks-shelf';
import { useNewBenchmarkShelves } from './use-new-benchmark-shelves';

const keyExtractor = (item: NewBenchmarksListItem) => item.key;
// Headers and rows recycle into their own pools.
const getItemType = (item: NewBenchmarksListItem) => item.kind;
const neverSeen = () => null;

/**
 * See all for Home's New benchmarks shelf (`app/(tabs)/home/new-benchmarks.tsx`):
 * every shelf of the same `newBenchmarksForMe` answer, up to 50 climbs each, so
 * it lists the climbs the shelf counts. One section per shelf, headed by its
 * boards and "{n} new", then its climbs as the shelf's rows; a tap opens the
 * play drawer the same way.
 *
 * Opening it marks the shelves it shows as seen, and only those, so Home hides
 * them until something newer lands (docs/data/new-benchmarks.md).
 */
export default function NewBenchmarksScreen() {
  const { t } = useTranslation('feed');
  const { t: tCommon } = useTranslation('common');
  const navigation = useNavigation();
  const { systemColors } = useTheme();
  const { scrollBottomPadding } = useBottomChromeMetrics();
  const params = useLocalSearchParams<{ boardUuid?: string }>();
  const boardUuid = typeof params.boardUuid === 'string' && params.boardUuid ? params.boardUuid : null;
  const { shelves, viewerId, status, fetchStatus, refetch } = useNewBenchmarkShelves(
    boardUuid,
    true,
    NEW_BENCHMARKS_LIST_PER_BOARD,
  );

  const items = useMemo(() => (shelves ? buildNewBenchmarksListItems(shelves) : []), [shelves]);
  const titleKind = useMemo(() => buildNewBenchmarksShelf(shelves, neverSeen)?.titleKind ?? 'benchmark', [shelves]);
  const resolveTitle = () => {
    if (titleKind === 'verified') {
      return t('mobile.home.sections.newBenchmarks.titleVerified');
    }
    if (titleKind === 'benchmark') {
      return t('mobile.home.sections.newBenchmarks.titleBenchmarks');
    }
    return t('mobile.home.sections.newBenchmarks.titleMixed');
  };
  const title = resolveTitle();
  useEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

  // The shelves on screen are seen; a shelf this list did not show keeps its mark.
  const shownFitKeys = useMemo(() => (shelves ? listedFitKeys(shelves) : []), [shelves]);
  useEffect(() => {
    if (viewerId && shownFitKeys.length > 0) {
      markNewBenchmarksSeen(viewerId, shownFitKeys);
    }
  }, [viewerId, shownFitKeys]);

  const openClimb = useOpenNewBenchmark('list');
  const renderItem = useCallback(
    ({ item }: { item: NewBenchmarksListItem }) =>
      item.kind === 'header' ? (
        <NewBenchmarksSectionHeader
          boardNames={item.boardNames}
          benchmarkTerm={item.benchmarkTerm}
          totalNew={item.totalNew}
        />
      ) : (
        <NewBenchmarkListRow row={item.row} position={item.position} onOpen={openClimb} />
      ),
    [openClimb],
  );

  const offline = useOfflineQueryState({ status, fetchStatus, data: shelves });
  const empty = items.length === 0;
  const contentStyle = useMemo(() => ({ paddingBottom: scrollBottomPadding + spacing[4] }), [scrollBottomPadding]);

  const resolveListEmptyComponent = () => {
    if (!empty) {
      return null;
    }
    if (offline.isBlocked && offline.reason) {
      return <OfflineState reason={offline.reason} onRetry={refetch} />;
    }
    if (status === 'error') {
      return (
        <EmptyState
          size="screen"
          title={t('mobile.home.sections.newBenchmarks.listError')}
          actions={<TextAction label={tCommon('actions.retry')} onPress={refetch} />}
        />
      );
    }
    if (status === 'pending') {
      return (
        <View style={styles.spinner}>
          <ActivityIndicator size="large" />
        </View>
      );
    }
    return <EmptyState size="screen" title={t('mobile.home.sections.newBenchmarks.listEmpty')} />;
  };
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.groupedBackground }]} testID="new-benchmarks-screen">
      <FlashList
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        ListEmptyComponent={resolveListEmptyComponent()}
      />
    </View>
  );
}

const NewBenchmarksSectionHeader = memo(function NewBenchmarksSectionHeader({
  boardNames,
  benchmarkTerm,
  totalNew,
}: {
  boardNames: string[];
  benchmarkTerm: string;
  totalNew: number;
}) {
  const { t } = useTranslation('feed');
  const caption =
    benchmarkTerm === 'verified'
      ? t('mobile.home.sections.newBenchmarks.listCaptionVerified', { count: totalNew })
      : t('mobile.home.sections.newBenchmarks.listCaptionBenchmark', { count: totalNew });
  return (
    <View style={styles.sectionHeader}>
      <ShelfHeader title={boardNames.join(', ')} caption={caption} />
    </View>
  );
});

/**
 * A shelf row in its grouped card. The card is drawn row by row so the list
 * stays virtualized; `position` rounds the first and last row's corners and
 * keeps the hairline off the last one.
 */
const NewBenchmarkListRow = memo(function NewBenchmarkListRow({
  row,
  position,
  onOpen,
}: {
  row: NewBenchmarkRow;
  position: NewBenchmarkCardPosition;
  onOpen: (row: NewBenchmarkRow) => void;
}) {
  const { systemColors } = useTheme();
  const roundTop = position === 'only' || position === 'first';
  const roundBottom = position === 'only' || position === 'last';
  const cardStyle = useMemo(
    () => [
      styles.card,
      { backgroundColor: systemColors.secondaryGroupedBackground },
      roundTop ? styles.roundTop : null,
      roundBottom ? styles.roundBottom : null,
    ],
    [systemColors.secondaryGroupedBackground, roundTop, roundBottom],
  );
  const separatorStyle = useMemo(
    () => [styles.separator, { backgroundColor: systemColors.separator }],
    [systemColors.separator],
  );
  return (
    <View style={styles.rowGutter}>
      <View style={cardStyle}>
        <NewBenchmarkClimbRow
          row={row}
          onOpen={onOpen}
          testID={`new-benchmarks-list-${row.entry.climb.uuid}-${row.entry.angle}`}
        />
        {roundBottom ? null : <View style={separatorStyle} />}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  spinner: {
    paddingVertical: spacing[8],
    alignItems: 'center',
  },
  sectionHeader: {
    paddingTop: spacing[5],
    paddingBottom: SHELF_HEADER_CONTENT_GAP,
  },
  rowGutter: {
    paddingHorizontal: spacing[4],
  },
  card: {
    overflow: 'hidden',
  },
  roundTop: {
    borderTopLeftRadius: cardCorners.borderRadius,
    borderTopRightRadius: cardCorners.borderRadius,
    borderCurve: cardCorners.borderCurve,
  },
  roundBottom: {
    borderBottomLeftRadius: cardCorners.borderRadius,
    borderBottomRightRadius: cardCorners.borderRadius,
    borderCurve: cardCorners.borderCurve,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginStart: artRowTextStart('large'),
  },
});
