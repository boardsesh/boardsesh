// One vertical scroll, no in-page tabs. A FlashList over the hero and the switched-on
// sections, so a long page only holds the cards near the screen; Top sends virtualises
// its own board art inside its row.
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { memo, useMemo, type ReactElement, type ReactNode } from 'react';
import { RefreshControl, StyleSheet, View, type ScrollViewProps } from 'react-native';
import type { ScrollEdgeListProps } from '../../hooks/use-scroll-edge-backdrop';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';

/**
 * `card`: a headerless card sits 16pt under what precedes it. `shelf` (default): 28pt.
 * `bare`: no gap of its own, for a shelf that spaces itself and may draw nothing.
 */
export type ProfileSummaryRhythm = 'card' | 'shelf' | 'bare';

export type ProfileSummarySection = {
  key: string;
  node: ReactNode;
  rhythm?: ProfileSummaryRhythm;
  /** Drawn faded: it shows the scope before while the one picked loads. */
  stale?: boolean;
};

/** How far a card fades while it stands in for a scope that is still loading. */
export const PROFILE_STALE_OPACITY = 0.4;

export type ProfileSummaryViewProps = {
  topInset: number;
  bottomInset: number;
  nativeRootHeader: boolean;
  hero: ReactNode;
  sections: readonly ProfileSummarySection[];
  footer?: ReactNode;
  /** The root tab's scroll-edge reporting, when the screen has pinned chrome. */
  scrollEdgeProps?: ScrollEdgeListProps;
  onScroll?: ScrollViewProps['onScroll'];
  refreshing?: boolean;
  onRefresh?: () => void;
};

type Row = { key: string; node: ReactNode; rhythm: ProfileSummaryRhythm | 'hero'; stale: boolean };

const RHYTHM_STYLE = {
  hero: null,
  bare: null,
  card: { marginTop: spacing[4] },
  shelf: { marginTop: SHELF_SECTION_GAP },
} as const;

const ProfileSummaryRow = memo(function ProfileSummaryRow({ row }: { row: Row }) {
  return (
    <View
      style={[RHYTHM_STYLE[row.rhythm], row.stale ? styles.stale : null]}
      accessibilityState={row.stale ? { busy: true } : undefined}
    >
      {row.node}
    </View>
  );
});

const renderRow: ListRenderItem<Row> = ({ item }) => <ProfileSummaryRow row={item} />;
const keyOfRow = (row: Row) => row.key;
const typeOfRow = (row: Row) => row.key;

export const ProfileSummaryView = memo(function ProfileSummaryView({
  topInset,
  bottomInset,
  nativeRootHeader,
  hero,
  sections,
  footer,
  scrollEdgeProps,
  onScroll,
  refreshing = false,
  onRefresh,
}: ProfileSummaryViewProps) {
  const { brandColors } = useTheme();
  const rows = useMemo<Row[]>(
    () => [
      { key: 'hero', node: hero, rhythm: 'hero', stale: false },
      ...sections.map((section) => ({
        key: section.key,
        node: section.node,
        rhythm: section.rhythm ?? 'shelf',
        stale: section.stale === true,
      })),
    ],
    [hero, sections],
  );
  const refreshControl: ReactElement | undefined = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
  ) : undefined;
  return (
    <FlashList
      data={rows}
      renderItem={renderRow}
      keyExtractor={keyOfRow}
      getItemType={typeOfRow}
      ListFooterComponent={footer ? <>{footer}</> : null}
      maintainVisibleContentPosition={{ disabled: true }}
      {...scrollEdgeProps}
      onScroll={onScroll ?? scrollEdgeProps?.onScroll}
      contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
      scrollToOverflowEnabled={nativeRootHeader}
      contentContainerStyle={{ paddingTop: topInset, paddingBottom: bottomInset + spacing[8] }}
      scrollIndicatorInsets={{ top: topInset }}
      refreshControl={refreshControl}
      // The hero's wash reaches up behind the transparent bar; let it.
      style={styles.list}
    />
  );
});

const styles = StyleSheet.create({
  list: { overflow: 'visible' },
  stale: { opacity: PROFILE_STALE_OPACITY },
});
