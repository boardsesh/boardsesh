// The Logbook's states before it has rows to list (no user yet, offline,
// loading, failed) and its empty state, shared by the day-divider list
// (LogbookView) and the session list (LogbookSessionsScreenView).

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { OfflineQueryState } from '../../hooks/use-offline-query-state';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, opacity, spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { Icon } from '../Icon';
import { OfflineStateView } from '../OfflineStateView';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export type LogbookFeedState = {
  isPending: boolean;
  isError: boolean;
  isRefetching: boolean;
  isFetchingNextPage: boolean;
  /** The last results stand in while a new filter's load (the session list keeps them up). */
  isPlaceholderData?: boolean;
};

export type LogbookLoadStateProps = {
  userId?: string;
  offline: OfflineQueryState;
  feed: LogbookFeedState;
  /** Space above the placard, for a bar the content runs under. */
  topInset: number;
  handleRetry: () => void;
};

/** True while a placard stands in for the list (LogbookLoadState draws it). */
export function logbookShowsPlacard({
  userId,
  offline,
  feed,
}: Pick<LogbookLoadStateProps, 'userId' | 'offline' | 'feed'>) {
  return !userId || feed.isPending || feed.isError || !!(offline.isBlocked && offline.reason);
}

/** The placard that stands in for the list, or null once the list can draw. */
export function LogbookLoadState({ userId, offline, feed, topInset, handleRetry }: LogbookLoadStateProps) {
  const { t } = useTranslation('you');
  const { systemColors, brandColors } = useTheme();
  if (!userId || (feed.isPending && !(offline.isBlocked && offline.reason))) {
    return (
      <View style={[styles.centered, { paddingTop: topInset }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }
  if (offline.isBlocked && offline.reason) {
    return (
      <View style={[styles.centered, { paddingTop: topInset }]}>
        <OfflineStateView
          effectiveOffline={offline.isOffline}
          reason={offline.reason}
          errorTitle={t('mobile.logbook.errorTitle')}
          onRetry={handleRetry}
        />
      </View>
    );
  }
  if (!feed.isError) {
    return null;
  }
  return (
    <View style={[styles.errorContainer, { paddingTop: topInset }]}>
      <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
      <Text variant="headline" style={styles.errorTitle}>
        {t('mobile.logbook.errorTitle')}
      </Text>
      <Text tone="secondary" variant="subheadline" style={styles.errorBody}>
        {t('mobile.logbook.errorBody')}
      </Text>
      <PressableSurface
        onPress={handleRetry}
        disabled={feed.isRefetching}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.logbook.retry')}
        style={({ pressed }) => [
          styles.retryButton,
          { borderColor: brandColors.primary },
          feed.isRefetching && styles.retryButtonDisabled,
          pressed && !feed.isRefetching && { backgroundColor: `${brandColors.primary}1A` },
        ]}
      >
        <Text variant="footnote" color={systemColors.accent}>
          {t('mobile.logbook.retry')}
        </Text>
      </PressableSurface>
    </View>
  );
}

export type LogbookEmptyStateProps = {
  viewerIsOwner: boolean;
  isFiltered: boolean;
  handleClearFilters: () => void;
  boardLinkPrompt?: ReactNode;
};

/** No rows: a filter emptied the list, or nothing is logged yet. */
export function LogbookEmptyState({
  viewerIsOwner,
  isFiltered,
  handleClearFilters,
  boardLinkPrompt,
}: LogbookEmptyStateProps) {
  const { t } = useTranslation('you');
  const resolveTitle = () => {
    if (isFiltered) {
      return t('mobile.logbook.emptyFiltered');
    }
    return viewerIsOwner ? t('mobile.logbook.empty') : t('mobile.logbook.emptyOther');
  };
  return (
    <EmptyState
      size="section"
      style={styles.empty}
      icon="tick.outline"
      title={resolveTitle()}
      actions={
        <>
          {isFiltered ? (
            <Button
              title={t('mobile.logbook.clearFilters')}
              onPress={handleClearFilters}
              variant="tonal"
              size="medium"
            />
          ) : null}
          {/* Unfiltered only: a logbook emptied by a filter says nothing about
              whether a board account is linked. */}
          {boardLinkPrompt}
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingTop: 120 },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
    gap: spacing[2],
  },
  errorTitle: { marginTop: spacing[3], textAlign: 'center' },
  errorBody: { textAlign: 'center' },
  retryButton: {
    marginTop: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    borderRadius: borderRadius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  retryButtonDisabled: { opacity: opacity.disabled },
});
