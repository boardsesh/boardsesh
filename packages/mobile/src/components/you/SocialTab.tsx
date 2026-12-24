import { ReadableColumn } from '../ReadableColumn';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { ScrollEdgeListReset, type ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { useEndReachedWhileFocused } from '../../hooks/use-end-reached-while-focused';
import { useHideOnScroll } from '../../hooks/use-hide-on-scroll';
import { PressableSurface } from '../PressableSurface';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { PublicUserProfile } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { ActivityIndicator } from '../ActivityIndicator';
import { OfflineState } from '../OfflineState';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { SegmentedControl } from '../SegmentedControl';
import { SearchField } from '../SearchField';
import {
  ClimberSearchEmptyState,
  ClimberSearchErrorState,
  ClimberSearchPersonRow,
  mapSearchResults,
  useDebouncedClimberSearch,
  type SocialPerson,
} from './ClimberSearch';
import {
  useFollowers,
  useFollowing,
  usePublicProfile,
  useSearchUsers,
  useToggleUserFollow,
} from '../../lib/graphql/hooks';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { getCachedNumberFormat } from '../../lib/intl-formatter-cache';
import { borderRadius, spacing } from '../../theme/tokens';
import { useTheme } from '../../providers/theme-provider';

type SocialMode = 'followers' | 'following' | 'search';

type SocialTabProps = {
  userId: string | undefined;
  /** The Profile tab's `useScrollEdgeBackdrop().list`: tells the floating header
   *  when this tab's list is scrolled under it. Undefined under an opaque header. */
  scrollEdge?: ScrollEdgeBackdrop;
  topInset?: number;
  registerScrollToTop?: (scrollToTop: (() => void) | null) => void;
};

const EMPTY_PEOPLE: SocialPerson[] = [];

export function SocialTab({ userId, scrollEdge, topInset = 0, registerScrollToTop }: SocialTabProps) {
  const nativeRootHeader = useNativeRootHeader();
  // On the Profile tab the Android nav bar hides as this list scrolls down; each
  // sub-tab is its own scroll source, so switching sub-tabs never reads as a jump.
  const handleScroll = useHideOnScroll(scrollEdge?.listProps.onScroll);
  const { t } = useTranslation('you');
  const { systemColors, brandColors } = useTheme();
  const bottomChrome = useBottomChromeMetrics();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];

  const [mode, setMode] = useState<SocialMode>('followers');
  const [searchQuery, setSearchQuery] = useState('');
  const { trimmedSearchQuery, debouncedSearchQuery, searchIsDebouncing, canUseSearchQuery } =
    useDebouncedClimberSearch(searchQuery);

  const listRef = useRef<FlashListRef<SocialPerson>>(null);
  useEffect(() => {
    if (!registerScrollToTop) {
      return;
    }
    registerScrollToTop(() => listRef.current?.scrollToTop({ animated: true }));
    return () => registerScrollToTop(null);
  }, [listRef, registerScrollToTop]);

  const publicProfile = usePublicProfile(userId);
  const followers = useFollowers(userId, mode === 'followers');
  const following = useFollowing(userId, mode === 'following');
  const search = useSearchUsers(debouncedSearchQuery, mode === 'search' && canUseSearchQuery);
  const toggleFollow = useToggleUserFollow(userId);

  const followerCount = publicProfile.data?.followerCount ?? 0;
  const followingCount = publicProfile.data?.followingCount ?? 0;

  const people = useMemo<SocialPerson[]>(() => {
    if (mode === 'followers') {
      return followers.data?.pages.flatMap((page) => page.users) ?? EMPTY_PEOPLE;
    }

    if (mode === 'following') {
      return following.data?.pages.flatMap((page) => page.users) ?? EMPTY_PEOPLE;
    }

    return search.data?.pages.flatMap((page) => mapSearchResults(page.results)) ?? EMPTY_PEOPLE;
  }, [followers.data, following.data, mode, search.data]);

  const resolveActiveQuery = () => {
    if (mode === 'followers') {
      return followers;
    }
    if (mode === 'following') {
      return following;
    }
    return search;
  };
  const activeQuery = resolveActiveQuery();
  const showSearchHint = mode === 'search' && trimmedSearchQuery.length < 2;
  const canRefetchActiveQuery = mode !== 'search' || canUseSearchQuery;
  const isSearchDebouncing = mode === 'search' && searchIsDebouncing;
  // An offline fetch pauses instead of erroring (`networkMode: 'offlineFirst'`),
  // so it satisfies neither branch below and the spinner never clears. `offline`
  // outranks both.
  const offlineState = useOfflineQueryState(activeQuery);
  const showOffline = !showSearchHint && !isSearchDebouncing && offlineState.isBlocked && people.length === 0;
  const showInitialSpinner =
    !showOffline && (isSearchDebouncing || (!showSearchHint && activeQuery.isPending && people.length === 0));
  const showError =
    !showOffline && !showSearchHint && !isSearchDebouncing && activeQuery.isError && people.length === 0;
  const isRefreshing = publicProfile.isRefetching || (canRefetchActiveQuery && activeQuery.isRefetching);

  const segmentOptions = useMemo(
    () => [
      { key: 'followers' as const, label: t('mobile.social.followers') },
      { key: 'following' as const, label: t('mobile.social.following') },
      { key: 'search' as const, label: t('mobile.social.findFriends') },
    ],
    [t],
  );

  const handleRefresh = useCallback(() => {
    void publicProfile.refetch();
    if (canRefetchActiveQuery) {
      void activeQuery.refetch();
    }
  }, [activeQuery, canRefetchActiveQuery, publicProfile]);

  const handleEndReached = useEndReachedWhileFocused(() => {
    if (canRefetchActiveQuery && activeQuery.hasNextPage && !activeQuery.isFetchingNextPage) {
      void activeQuery.fetchNextPage();
    }
  });

  const handleToggleFollow = useCallback(
    (person: PublicUserProfile) => {
      if (person.id === userId) {
        return;
      }
      toggleFollow.mutate({ userId: person.id, isFollowedByMe: person.isFollowedByMe });
    },
    [toggleFollow, userId],
  );

  const renderItem = useCallback(
    ({ item }: { item: SocialPerson }) => {
      const isRowMutating = toggleFollow.isPending && toggleFollow.variables?.userId === item.id;

      return (
        <ClimberSearchPersonRow
          person={item}
          currentUserId={userId}
          isMutating={isRowMutating}
          onToggleFollow={handleToggleFollow}
        />
      );
    },
    [handleToggleFollow, toggleFollow.isPending, toggleFollow.variables?.userId, userId],
  );

  const header = useMemo(
    () => (
      <View>
        <View style={styles.summaryRow}>
          <SocialStatCard
            label={t('mobile.social.followers')}
            value={followerCount}
            icon="people"
            active={mode === 'followers'}
            onPress={() => setMode('followers')}
          />
          <SocialStatCard
            label={t('mobile.social.following')}
            value={followingCount}
            icon="person.badge.plus"
            active={mode === 'following'}
            onPress={() => setMode('following')}
          />
        </View>

        <View style={styles.segmentWrap}>
          <SegmentedControl
            options={segmentOptions}
            selectedKey={mode}
            onSelect={setMode}
            trackColor={systemColors.fill}
            accessibilityLabel={t('mobile.social.title')}
          />
        </View>

        {mode === 'search' ? (
          <View style={styles.searchWrap}>
            <SearchField
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t('mobile.social.searchPlaceholder')}
              clearAccessibilityLabel={t('mobile.social.clearSearch')}
            />
          </View>
        ) : null}
      </View>
    ),
    [followerCount, followingCount, mode, searchQuery, segmentOptions, systemColors.fill, t],
  );

  if (!userId) {
    return (
      <View style={[styles.centered, { paddingTop: topInset }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  const resolveListEmptyComponent = () => {
    if (showOffline && offlineState.reason) {
      return <OfflineState reason={offlineState.reason} onRetry={handleRefresh} />;
    }
    if (showInitialSpinner) {
      return (
        <View style={styles.stateBlock}>
          <ActivityIndicator size="large" />
        </View>
      );
    }
    if (showError) {
      return <ClimberSearchErrorState onRetry={handleRefresh} />;
    }
    if (mode === 'search') {
      return <ClimberSearchEmptyState query={trimmedSearchQuery} />;
    }
    return <SocialEmptyState mode={mode === 'followers' ? 'followers' : 'following'} />;
  };
  const resolveData = () => {
    if (showInitialSpinner || showSearchHint || showError || showOffline) {
      return EMPTY_PEOPLE;
    }
    return people;
  };
  return (
    <ReadableColumn style={styles.flex}>
      {/* The signed-out branch above unmounts the list. */}
      <ScrollEdgeListReset edge={scrollEdge} />
      <FlashList
        ref={listRef}
        data={resolveData()}
        renderItem={renderItem}
        keyExtractor={(person) => person.id}
        {...scrollEdge?.listProps}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        contentContainerStyle={{ paddingTop: topInset, paddingBottom }}
        scrollIndicatorInsets={{ top: topInset }}
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor={brandColors.primary} />
        }
        ListEmptyComponent={resolveListEmptyComponent()}
        ListFooterComponent={
          activeQuery.isFetchingNextPage ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" />
            </View>
          ) : null
        }
      />
    </ReadableColumn>
  );
}

function SocialStatCard({
  label,
  value,
  icon,
  active,
  onPress,
}: {
  label: string;
  value: number;
  icon: 'people' | 'person.badge.plus';
  active: boolean;
  onPress: () => void;
}) {
  const { systemColors, selection } = useTheme();
  const color = active ? selection.text : systemColors.secondaryLabel;

  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${value} ${label}`}
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.statCard,
        {
          backgroundColor: active ? selection.fill : systemColors.secondaryBackground,
          borderColor: active ? selection.checkmark : systemColors.separator,
        },
        pressed && { opacity: 0.75 },
      ]}
    >
      <Icon name={icon} size={20} color={color} />
      {/* Not colour alone (HIG Color and Contrast / WCAG 1.4.1): the active card also carries a glyph. */}
      {active ? (
        <View style={styles.activeCheck} pointerEvents="none">
          <Icon name="check.small" size={16} color={selection.checkmark} />
        </View>
      ) : null}
      <Text variant="title3" style={styles.statValue}>
        {getCachedNumberFormat(undefined).format(value)}
      </Text>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {label}
      </Text>
    </PressableSurface>
  );
}

function SocialEmptyState({ mode }: { mode: Exclude<SocialMode, 'search'> }) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();

  const title = mode === 'followers' ? t('mobile.social.emptyFollowers') : t('mobile.social.emptyFollowing');

  return (
    <View style={styles.stateBlock}>
      <Icon name="people" size={48} color={systemColors.tertiaryLabel} />
      <Text tone="secondary" variant="headline" style={styles.stateTitle}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minHeight: 0 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  summaryRow: {
    flexDirection: 'row',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
  },
  statCard: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: borderRadius.lg,
    padding: spacing[4],
    gap: spacing[1],
  },
  activeCheck: {
    position: 'absolute',
    top: spacing[2],
    right: spacing[2],
  },
  statValue: {
    fontWeight: '700',
  },
  segmentWrap: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[4],
    paddingBottom: spacing[2],
  },
  searchWrap: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
  },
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
  footer: {
    paddingVertical: spacing[5],
    alignItems: 'center',
  },
});
