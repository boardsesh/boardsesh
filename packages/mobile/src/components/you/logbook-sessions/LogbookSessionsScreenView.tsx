// The Logbook screen with sessions on (epic #8761). On iOS Liquid Glass the bar
// is transparent with a large title and the search field stacked under it; the
// list runs under the bar and each session's header pins right below it. On
// Material the bar stays opaque and the list starts below it.
//
// The pinned-header workaround (owner pick, 2026-12-15):
// 1. FlashList's sticky copy is an overlay outside the scroll view, so
//    `stickyHeaderConfig.offset` places it under the bar: the live
//    `useHeaderHeight()`, which follows the large title as it collapses.
// 2. FlashList also adds that offset as a top margin before the first item.
//    The automatic inset already clears the bar, so an empty list header with
//    `marginBottom: -offset` takes it back, and the capsules are data row 0
//    (not the list header) so the pin line matches the screen.
// 3. `hideRelatedCell`: the in-list copy would otherwise show through the glass.
// 4. FlashList works out where a header is pushed off only on scroll events. A
//    fling's last event or a jump (status-bar tap) can leave it stale, the
//    header pushed out; a 1 pt nudge and back sends the event a finger would.
//    It runs only after a fling settles with a header pinned, and after a jump.

import { FlashList, type FlashListProps, type FlashListRef } from '@shopify/flash-list';
import { Stack, type NativeStackNavigationOptions } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { useHeaderBlurEffect } from '../../../hooks/use-header-blur-effect';
import type { HeaderSearchBarOptions } from '../../../hooks/use-header-search-field';
import { useNativeRootHeader } from '../../../hooks/use-native-root-header';
import type { OfflineQueryState } from '../../../hooks/use-offline-query-state';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { ActivityIndicator } from '../../ActivityIndicator';
import { ReadableColumn } from '../../ReadableColumn';
import { SignInForHistory } from '../LogbookView';
import { logbookScreenOptions } from '../LogbookScreenView';
import { LogbookEmptyState, LogbookLoadState, logbookShowsPlacard, type LogbookFeedState } from '../LogbookLoadState';
import { LogbookControlsContext } from './logbook-controls-slot';
import type { LogbookSessionScreenRow } from './logbook-session-screen-rows';

export type LogbookSessionsScreenViewProps = {
  title: string;
  searchBarOptions: HeaderSearchBarOptions | undefined;
  /** The View options button. */
  headerRight?: NativeStackNavigationOptions['headerRight'];
  userId?: string;
  viewerIsOwner: boolean;
  offline: OfflineQueryState;
  feed: LogbookFeedState;
  isFiltered: boolean;
  requiresSignIn?: boolean;
  rows: LogbookSessionScreenRow[];
  stickyHeaderIndices: number[];
  renderItem: FlashListProps<LogbookSessionScreenRow>['renderItem'];
  /** The capsule row: data row 0, and above the empty state. */
  controls: ReactNode;
  paddingBottom: number;
  handleRetry: () => void;
  handleRefresh: () => void;
  handleEndReached: () => void;
  handleClearFilters: () => void;
  boardLinkPrompt?: ReactNode;
  overlays?: ReactNode;
  listRef?: React.RefObject<FlashListRef<LogbookSessionScreenRow> | null>;
  onLoad?: FlashListProps<LogbookSessionScreenRow>['onLoad'];
};

export function LogbookSessionsScreenView({
  title,
  searchBarOptions,
  headerRight,
  userId,
  viewerIsOwner,
  offline,
  feed,
  isFiltered,
  requiresSignIn,
  rows,
  stickyHeaderIndices,
  renderItem,
  controls,
  paddingBottom,
  handleRetry,
  handleRefresh,
  handleEndReached,
  handleClearFilters,
  boardLinkPrompt,
  overlays,
  listRef,
  onLoad,
}: LogbookSessionsScreenViewProps) {
  const signInPrompt = requiresSignIn ? <SignInForHistory /> : null;
  const { systemColors, brandColors } = useTheme();
  const glassBar = useNativeRootHeader();
  const headerBlurEffect = useHeaderBlurEffect();
  const headerHeight = useHeaderHeight();
  const options = useMemo(
    (): NativeStackNavigationOptions => ({
      ...(glassBar
        ? {
            headerShown: true,
            headerTransparent: true,
            headerLargeTitle: true,
            headerBlurEffect,
            headerShadowVisible: false,
            headerLargeTitleShadowVisible: false,
            headerLargeTitleStyle: { color: systemColors.label },
            title,
          }
        : logbookScreenOptions(title)),
      headerSearchBarOptions: searchBarOptions,
      headerRight,
    }),
    [glassBar, headerBlurEffect, systemColors.label, title, searchBarOptions, headerRight],
  );
  const offset = glassBar ? headerHeight : 0;
  const stickyHeaderConfig = useMemo(() => ({ offset, hideRelatedCell: true }), [offset]);
  const cancelOffsetStyle = useMemo(() => ({ marginBottom: -offset }), [offset]);

  const ownRef = useRef<FlashListRef<LogbookSessionScreenRow>>(null);
  const resolvedRef = listRef ?? ownRef;
  // A new filter loading behind the last results is not a pull to refresh: no spinner for it.
  const refreshing = feed.isRefetching && !feed.isPlaceholderData;
  const firstStickyIndex = stickyHeaderIndices[0];
  const nudge = useCallback(() => {
    const list = resolvedRef.current;
    // Nothing to re-pin with no headers, and a nudge mid pull-to-refresh would fight the spinner.
    if (!list || refreshing || firstStickyIndex == null) {
      return;
    }
    const at = list.getAbsoluteLastScrollOffset();
    list.scrollToOffset({ offset: at + 1, animated: false });
    requestAnimationFrame(() => list.scrollToOffset({ offset: at, animated: false }));
  }, [resolvedRef, refreshing, firstStickyIndex]);
  // Only a fling's last event leaves a pinned header stale; a finger that lifts
  // without momentum sent every event already. So nudge when a fling settles
  // with the list scrolled to (or past) the first header, where one is pinned.
  const flingingRef = useRef(false);
  const handleMomentumScrollBegin = useCallback(() => {
    flingingRef.current = true;
  }, []);
  const handleMomentumScrollEnd = useCallback(() => {
    const flung = flingingRef.current;
    flingingRef.current = false;
    const list = resolvedRef.current;
    if (flung && list && firstStickyIndex != null && list.getFirstVisibleIndex() >= firstStickyIndex) {
      nudge();
    }
  }, [resolvedRef, firstStickyIndex, nudge]);

  const renderBody = () => {
    if (logbookShowsPlacard({ userId, offline, feed })) {
      // The capsules stay while the feed loads, fails or waits for a signal, so
      // a filter can still be changed or cleared from here.
      return (
        <View style={[styles.flex, { paddingTop: offset }]}>
          {controls}
          <LogbookLoadState userId={userId} offline={offline} feed={feed} topInset={0} handleRetry={handleRetry} />
        </View>
      );
    }
    return (
      <FlashList
        ref={resolvedRef}
        testID="logbook-screen"
        data={rows}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemType={getRowType}
        stickyHeaderIndices={stickyHeaderIndices}
        stickyHeaderConfig={stickyHeaderConfig}
        contentInsetAdjustmentBehavior={glassBar ? 'automatic' : 'never'}
        ListHeaderComponent={EmptyHeader}
        ListHeaderComponentStyle={cancelOffsetStyle}
        contentContainerStyle={{ paddingBottom }}
        onMomentumScrollBegin={handleMomentumScrollBegin}
        onMomentumScrollEnd={handleMomentumScrollEnd}
        onScrollToTop={nudge}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        onLoad={onLoad}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={brandColors.primary} />
        }
        ListFooterComponent={
          feed.isFetchingNextPage ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" />
            </View>
          ) : (
            signInPrompt
          )
        }
        ListEmptyComponent={
          <>
            {controls}
            <LogbookEmptyState
              viewerIsOwner={viewerIsOwner}
              isFiltered={isFiltered}
              handleClearFilters={handleClearFilters}
              boardLinkPrompt={boardLinkPrompt}
            />
          </>
        }
      />
    );
  };

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <Stack.Screen options={options} />
      <LogbookControlsContext.Provider value={controls}>
        <ReadableColumn style={styles.flex}>{renderBody()}</ReadableColumn>
      </LogbookControlsContext.Provider>
      {overlays}
    </View>
  );
}

function EmptyHeader() {
  return null;
}

function keyExtractor(row: LogbookSessionScreenRow) {
  return row.key;
}

// Headers, summaries, ticks and the capsule row recycle in their own pools.
function getRowType(row: LogbookSessionScreenRow) {
  if (row.type === 'entry') {
    return row.cardPosition == null ? 'entry-plain' : 'entry-card';
  }
  return row.type;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minHeight: 0 },
  footer: { paddingVertical: spacing[5], alignItems: 'center' },
});
