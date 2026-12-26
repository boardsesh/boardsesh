import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { BottomSheet } from '../sheet-presentation';
import type { GroupedNotification, SocialEntityType } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { HeaderTrailingButton } from '../HeaderActionButtons';
import { Icon } from '../Icon';
import { Button } from '../Button';
import { ActivityIndicator } from '../ActivityIndicator';
import { OfflineState } from '../OfflineState';
import { CommentSheet } from '../you/CommentSheet';
import { notificationClimbRender } from './notification-climb-render';
import { NotificationRow } from './NotificationRow';
import { isAnswerableBoardAccessRequest } from './answerable-notification';
import { useNotificationNavigation, type OpenCommentThread } from './use-notification-navigation';
import { useUndoSetupChange } from './use-undo-setup-change';
import {
  useAnswerBoardAccessRequest,
  useAnswerFollowRequest,
  useGroupedNotifications,
  useMarkAllAsRead,
  useRequestNotification,
  isRequestNotificationUuid,
  useUnreadNotificationCount,
} from '../../lib/graphql/hooks/use-notifications';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useTheme } from '../../providers/theme-provider';
import { useDirectorySetupSuggestionsEnabled } from '../../providers/feature-flags-provider';
import { spacing } from '../../theme/tokens';

// Module-level so the empty-list identity is stable across renders, and hoisted
// so FlashList's `keyExtractor` prop keeps one identity for the list's lifetime
// (perf playbook rule 3) instead of a fresh arrow each pass.
const EMPTY_GROUPS: GroupedNotification[] = [];
const keyExtractor = (group: GroupedNotification) => group.uuid;

/**
 * Four row shapes share this list: a 44x56 board thumbnail, a 40pt avatar,
 * a follow request with its Approve / Decline buttons, and a climber's setup
 * change with its Undo. FlashList recycles a cell's subtree across items, so without this it
 * would hand a thumbnail cell to an avatar row and remount the whole leading
 * slot mid-scroll. Separate types keep a recycling pool per shape — the same
 * thing GymListPanel and LogbookTab do. Hoisted so the prop identity is stable.
 */
const getItemType = (group: GroupedNotification) => {
  if (group.type === 'follow_request' || isAnswerableBoardAccessRequest(group)) {
    return 'followRequest';
  } else {
    if (group.type === 'board_setup_changed_by_climber') {
      return 'setupChange';
    } else {
      if (notificationClimbRender(group)) {
        return 'climb';
      } else {
        return 'plain';
      }
    }
  }
};

/** The thread a tapped comment/vote row opens; null while the sheet is closed. */
type CommentThread = { entityType: SocialEntityType; entityId: string; isOwnLog: boolean };

/**
 * The notifications list — one screen component shared by the Home and Profile
 * tab stacks (each registers a 1-line re-export stub, the same shape session
 * detail uses), so the bell in the Home chrome pushes inside Home's stack and
 * Back returns to the feed.
 *
 * Grouping is server-side: the backend collapses rows by
 * (type, entity_type, entity_id) in SQL, so the client only flattens pages.
 */
export default function NotificationsScreen() {
  const { t } = useTranslation('notifications');
  const { t: tCommon } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const navigation = useNavigation();
  const bottomChrome = useBottomChromeMetrics();
  const focused = useIsFocused();
  const { request } = useLocalSearchParams<{ request?: string | string[] }>();
  const requestUuid = isRequestNotificationUuid(request) ? request : undefined;
  const requestQuery = useRequestNotification(requestUuid, focused);
  // A tapped ask gets its own single-actor row even when the regular inbox
  // groups several askers on a board or the ask is older than the first page.
  // Once answered or cancelled, the server returns null and the full inbox resumes.
  const showingRequest = !!requestUuid && requestQuery.data !== null;

  // Destructured, not held as `query`: React Query mints a fresh result object
  // on every render, so a callback listing the whole object as a dep gets a new
  // identity each pass and its `useCallback` buys nothing. These members are
  // stable across renders.
  const {
    data,
    status: listStatus,
    fetchStatus: listFetchStatus,
    isPending: listPending,
    isError: listError,
    isRefetching: listRefetching,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useGroupedNotifications(focused && !showingRequest);
  const unreadCount = useUnreadNotificationCount();
  const { mutate: markAllAsRead } = useMarkAllAsRead();
  // Stable (React Query's mutateAsync), so it can ride into every memoized row.
  const answerFollowRequest = useAnswerFollowRequest();
  const answerBoardAccessRequest = useAnswerBoardAccessRequest();
  // Undo on a climber's setup change, behind the same flag as the setup fields.
  const undoSetupChange = useUndoSetupChange();
  const setupSuggestionsEnabled = useDirectorySetupSuggestionsEnabled();
  const onUndoSetupChange = setupSuggestionsEnabled ? undoSetupChange : undefined;

  // The comment thread lives here rather than in the navigation hook so that
  // hook keeps returning ONE stable callback: `openCommentThread` is empty-dep
  // (setState identity is stable), so opening a thread doesn't churn
  // `renderItem` and re-render every memoized row.
  const commentSheetRef = useRef<BottomSheet | null>(null);
  const [commentThread, setCommentThread] = useState<CommentThread | null>(null);
  const openCommentThread = useCallback<OpenCommentThread>((entityType, entityId, isOwnLog) => {
    setCommentThread({ entityType, entityId, isOwnLog });
    commentSheetRef.current?.snapToIndex(0);
  }, []);
  const closeCommentThread = useCallback(() => setCommentThread(null), []);

  const handlePress = useNotificationNavigation(openCommentThread);

  const requestNotification = requestQuery.data;
  const groups = useMemo(() => {
    if (showingRequest) {
      if (requestNotification) {
        return [requestNotification];
      } else {
        return EMPTY_GROUPS;
      }
    } else {
      return data?.pages.flatMap((page) => page.groups) ?? EMPTY_GROUPS;
    }
  }, [showingRequest, requestNotification, data]);
  const status = showingRequest ? requestQuery.status : listStatus;
  const fetchStatus = showingRequest ? requestQuery.fetchStatus : listFetchStatus;
  const isPending = showingRequest ? requestQuery.isPending : listPending;
  const isError = showingRequest ? requestQuery.isError : listError;
  const isRefetching = showingRequest ? requestQuery.isRefetching : listRefetching;
  const refetchRequest = requestQuery.refetch;

  // Notifications are network-only. `query-provider` runs React Query in
  // `offlineFirst`, so an offline fetch PAUSES rather than failing: `isPending`
  // never clears and the screen would spin forever without this branch.
  const offline = useOfflineQueryState({ status, fetchStatus, data: showingRequest ? requestNotification : data });
  const showOffline = offline.isBlocked && groups.length === 0;
  const showSpinner = !showOffline && isPending && groups.length === 0;
  const showError = !showOffline && isError && groups.length === 0;

  const handleMarkAllAsRead = useCallback(() => markAllAsRead(), [markAllAsRead]);
  const handleRefresh = useCallback(() => {
    if (showingRequest) {
      void refetchRequest({ cancelRefetch: false });
    } else {
      void refetch({ cancelRefetch: false });
    }
  }, [showingRequest, refetchRequest, refetch]);

  const handleEndReached = useCallback(() => {
    if (!showingRequest && focused && hasNextPage && !isFetchingNextPage && !isRefetching && fetchStatus === 'idle') {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [showingRequest, focused, hasNextPage, isFetchingNextPage, isRefetching, fetchStatus, fetchNextPage]);

  // "Mark all as read" lives in the native header rather than the list body, so
  // it stays reachable while the list is scrolled (the `setters` / `zone` filter
  // screens set the precedent). Shown only when there is something to mark AND
  // something on screen to mark it against — mirrors web's
  // `groupedNotifications.length > 0 && unreadCount > 0`, which keeps the action
  // off a first paint where the count query has resolved but the list has not.
  useEffect(() => {
    navigation.setOptions({
      headerRight:
        !showingRequest && unreadCount > 0 && groups.length > 0
          ? () => <HeaderTrailingButton label={t('markAllRead')} onPress={handleMarkAllAsRead} />
          : undefined,
    });
    // `groups.length` is a dep here on purpose. The perf playbook's ban on array
    // `.length` deps is about `renderItem` (it re-renders every row); this effect
    // only re-runs `setOptions` on the native header.
  }, [navigation, showingRequest, unreadCount, groups.length, handleMarkAllAsRead, t]);

  const renderItem = useCallback(
    ({ item }: { item: GroupedNotification }) => (
      <NotificationRow
        notification={item}
        onPress={handlePress}
        onAnswerFollowRequest={answerFollowRequest}
        onAnswerBoardAccessRequest={answerBoardAccessRequest}
        onUndoSetupChange={onUndoSetupChange}
      />
    ),
    [handlePress, answerFollowRequest, answerBoardAccessRequest, onUndoSetupChange],
  );

  const resolveListEmptyComponent = () => {
    if (showOffline && offline.reason) {
      return <OfflineState reason={offline.reason} onRetry={handleRefresh} />;
    }
    if (showSpinner) {
      return (
        <View style={styles.stateBlock}>
          <ActivityIndicator size="large" />
        </View>
      );
    }
    if (showError) {
      return (
        <View style={styles.stateBlock}>
          <Icon name="error" size={32} color={systemColors.error} />
          <Text tone="secondary" variant="headline" style={styles.stateTitle}>
            {t('errors.load')}
          </Text>
          <View style={styles.stateCta}>
            <Button title={tCommon('actions.retry')} onPress={handleRefresh} />
          </View>
        </View>
      );
    }
    return (
      <View style={styles.stateBlock}>
        <Icon name="notification" size={48} color={systemColors.tertiaryLabel} />
        <Text tone="secondary" variant="headline" style={styles.stateTitle}>
          {t('empty')}
        </Text>
      </View>
    );
  };
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <FlashList
        // No state ternary here: every one of showSpinner/showError/showOffline
        // is itself conjoined with `groups.length === 0`, so the list is already
        // empty whenever one is set and the state placards below own the screen.
        data={groups}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottomChrome.scrollBottomPadding + spacing[4] }}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={resolveListEmptyComponent()}
        ListFooterComponent={
          !showingRequest && isFetchingNextPage ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" />
            </View>
          ) : null
        }
        refreshControl={
          // `isRefetching` is `isFetching && !isPending`, which is also true while
          // a NEXT page loads — so without the guard the pull-to-refresh spinner
          // pops at the top of the list every time the user paginates at the
          // bottom. The footer spinner already owns that state.
          <RefreshControl
            refreshing={isRefetching && (showingRequest || !isFetchingNextPage)}
            onRefresh={handleRefresh}
            tintColor={brandColors.primary}
          />
        }
      />
      {/* No entityType while closed: the prop is optional, `entityId` is null,
          and that null is what disables the thread query. Naming a type here
          would signal an intent the closed sheet doesn't have. */}
      <CommentSheet
        sheetRef={commentSheetRef}
        entityId={commentThread?.entityId ?? null}
        entityType={commentThread?.entityType}
        isOwnLog={commentThread?.isOwnLog}
        onClose={closeCommentThread}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stateBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: spacing[16],
    paddingHorizontal: spacing[8],
    gap: spacing[2],
  },
  stateTitle: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  stateCta: {
    marginTop: spacing[3],
  },
  footer: {
    paddingVertical: spacing[5],
    alignItems: 'center',
  },
});
