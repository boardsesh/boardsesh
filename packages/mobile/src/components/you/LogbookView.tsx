import { FlashList, type FlashListProps } from '@shopify/flash-list';
import type { ReactElement, ReactNode } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import type { OfflineQueryState } from '../../hooks/use-offline-query-state';
import { ScrollEdgeListReset, type ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { useTranslation } from 'react-i18next';
import { openSignIn } from '../../lib/routing/open-sign-in';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { Button } from '../Button';
import { ActivityIndicator } from '../ActivityIndicator';
import { ReadableColumn } from '../ReadableColumn';
import type { LogbookScreenListRow } from './logbook-list-rows';
import { LogbookEmptyState, LogbookLoadState, logbookShowsPlacard, type LogbookFeedState } from './LogbookLoadState';
export function SignInForHistory() {
  const { t } = useTranslation('feed');
  const router = useScopedRouter();
  return (
    <Button variant="tonal" size="medium" title={t('olderLogsSignIn')} onPress={() => openSignIn(router, 'root')} />
  );
}
export type LogbookViewProps = {
  userId?: string;
  viewerIsOwner: boolean;
  hasComposedHeader: boolean;
  controls: ReactNode;
  /** Above the first day, on your own logbook. It scrolls with the rows, unlike the controls. */
  importEntry?: ReactElement | null;
  header?: ReactNode;
  overlays?: ReactNode;
  boardLinkPrompt?: ReactNode;
  headerMeasured: boolean;
  nativeRootHeader: boolean;
  headerHeight: number;
  scrollHeaderInset: number;
  paddingBottom: number;
  requiresSignIn?: boolean;
  offline: OfflineQueryState;
  isFiltered: boolean;
  listRows: LogbookScreenListRow[];
  renderItem: FlashListProps<LogbookScreenListRow>['renderItem'];
  scrollEdge?: ScrollEdgeBackdrop;
  handleScroll?: FlashListProps<LogbookScreenListRow>['onScroll'];
  handleRetry: () => void;
  handleRefresh: () => void;
  handleEndReached: () => void;
  handleClearFilters: () => void;
  feed: LogbookFeedState;
};
export function LogbookView({
  userId,
  viewerIsOwner,
  hasComposedHeader,
  controls,
  importEntry,
  header,
  overlays,
  boardLinkPrompt,
  headerMeasured,
  nativeRootHeader,
  headerHeight,
  scrollHeaderInset,
  paddingBottom,
  requiresSignIn,
  offline,
  isFiltered,
  listRows,
  renderItem,
  scrollEdge,
  handleScroll,
  handleRetry,
  handleRefresh,
  handleEndReached,
  handleClearFilters,
  feed,
}: LogbookViewProps) {
  const signInPrompt = requiresSignIn ? <SignInForHistory /> : null;
  const { brandColors } = useTheme();
  const renderLogbookLoadState = () => {
    if (logbookShowsPlacard({ userId, offline, feed })) {
      return (
        <View style={[styles.flex, { paddingTop: scrollHeaderInset }]}>
          {importEntry}
          <LogbookLoadState userId={userId} offline={offline} feed={feed} topInset={0} handleRetry={handleRetry} />
        </View>
      );
    }
    return (
      <>
        <ScrollEdgeListReset edge={scrollEdge} />
        <FlashList
          testID="logbook-screen"
          data={listRows}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          getItemType={getRowType}
          {...scrollEdge?.listProps}
          onScroll={handleScroll}
          // The native controls are measured after this list mounts. Keeping
          // a row anchored would scroll away the padding added for them.
          maintainVisibleContentPosition={
            hasComposedHeader && nativeRootHeader
              ? {
                  disabled: true,
                }
              : undefined
          }
          contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{
            paddingTop: scrollHeaderInset,
            paddingBottom,
          }}
          scrollIndicatorInsets={{
            top: scrollHeaderInset,
          }}
          refreshControl={
            <RefreshControl refreshing={feed.isRefetching} onRefresh={handleRefresh} tintColor={brandColors.primary} />
          }
          ListHeaderComponent={importEntry}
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
            <LogbookEmptyState
              viewerIsOwner={viewerIsOwner}
              isFiltered={isFiltered}
              handleClearFilters={handleClearFilters}
              boardLinkPrompt={boardLinkPrompt}
            />
          }
        />
      </>
    );
  };
  return (
    <View style={styles.flex}>
      <ReadableColumn style={styles.flex}>
        {hasComposedHeader ? null : controls}
        {/* UIKit supplies its title inset to the full-height scroll view. Material
            uses an opaque header, so its entire results frame starts below it. */}
        <View
          pointerEvents={headerMeasured ? 'auto' : 'none'}
          accessibilityElementsHidden={!headerMeasured}
          importantForAccessibility={headerMeasured ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.flex,
            hasComposedHeader && !nativeRootHeader && { paddingTop: headerHeight, overflow: 'hidden' },
            !headerMeasured && styles.unmeasuredContent,
          ]}
        >
          {renderLogbookLoadState()}
        </View>
      </ReadableColumn>

      {header}
      {overlays}
    </View>
  );
}
function keyExtractor(row: LogbookScreenListRow) {
  return row.key;
}

// Divider vs entry recycling pools — FlashList must never recycle a divider
// into a climb row or vice versa.
function getRowType(row: LogbookScreenListRow) {
  return row.type;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minHeight: 0 },
  unmeasuredContent: { opacity: 0 },
  footer: { paddingVertical: spacing[5], alignItems: 'center' },
});
