import { selectByVariant } from '../../theme/variants';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import type { CrewFeedItem } from '@boardsesh/shared-schema';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORY_CLIMBS } from '../../dev/fixtures/climbs';
import { StoryHomeBoardPill } from '../../dev/fixtures/home-board-pill';
import { SessionFeedStoryCard } from '../../dev/fixtures/session-feed';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { useNativeRootBarItems } from '../../hooks/use-native-root-bar-items';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useVerticalTabBar } from '../../hooks/use-vertical-tab-bar';
import { useTheme } from '../../providers/theme-provider';
import { NotificationsToolbarActionView } from '../chrome/NotificationsToolbarActionView';
import { accountRailItem, symbolBarItem } from '../chrome/root-bar-items';
import { HomeNativeBarView } from '../feed/HomeNativeBarView';
import { HomeTopChromeView } from '../feed/HomeTopChromeView';
import { iconMap } from '../icon-map';
import { STORY_FEED_SESSION } from '../session/workout/workout-story-fixtures';
import { UserAvatarToolbarActionView } from '../user-drawer/UserAvatarToolbarActionView';
import { HomeHeaderView } from './HomeHeaderView';
import { HomeView } from './HomeView';

const noop = () => {};
const feedAssetId = (item: CrewFeedItem) => item.id;
const ITEMS: CrewFeedItem[] = [0, 1, 2].map((index) => ({
  __typename: 'CrewSessionItem',
  id: `home-story-${index}`,
  occurredAt: '2026-10-26T10:00:00.000Z',
  session: {
    ...STORY_FEED_SESSION,
    hardestSend: {
      uuid: `tick-${index}`,
      userId: 'story-user',
      climbUuid: STORY_CLIMBS[0].uuid,
      climbName: STORY_CLIMBS[0].name,
      boardType: 'kilter',
      layoutId: 1,
      angle: 40,
      status: 'send',
      attemptCount: 3,
      difficultyName: STORY_CLIMBS[0].difficulty,
      isMirror: false,
      isBenchmark: false,
      isNoMatch: false,
      frames: STORY_CLIMBS[0].frames,
      climbedAt: '2026-10-26T10:00:00.000Z',
    },
    sessionId: `home-story-${index}`,
    socialEntityId: `home-story-${index}`,
  },
}));
const NO_ITEMS: CrewFeedItem[] = [];
/** One element for good, as the live pill: a new one is a new native title view. */
const BOARD_PILL = <StoryHomeBoardPill />;
const ACCOUNT_ITEM = accountRailItem({ label: 'Alex', onPress: noop });
const BELL_ITEM = symbolBarItem({
  label: 'Notifications',
  symbol: iconMap.notification.ios,
  onPress: noop,
  visibilityPriority: 'high',
  identifier: 'root.notifications',
});
type State = 'ready' | 'loading' | 'empty' | 'offline' | 'error' | 'signedOut';
/** Home with the crew feed; `arrival`, `notices` and `sections` draw above it, as on the live screen. */
export function HomeStory({
  state = 'ready',
  boardPill = BOARD_PILL,
  arrival,
  notices,
  sections,
  onReady = noop,
  onError = noop,
}: {
  state?: State;
  boardPill?: ReactNode;
  arrival?: ReactNode;
  notices?: ReactNode;
  sections?: ReactNode;
} & Partial<StoryRenderControls>) {
  const { t } = useTranslation('feed');
  const { variant } = useTheme();
  const nativeRootHeader = useNativeRootHeader();
  const nativeBarItems = useNativeRootBarItems();
  const onRail = useVerticalTabBar();
  const { onDisplayed: markReady, onViewableItemsChanged } = useVisibleArtReadiness(feedAssetId, onReady);
  const insets = useSafeAreaInsets();
  const bottomInset = useStoryBottomInset();
  const [chromeHeight, setChromeHeight] = useState(insets.top + 56);
  const renderItem = useCallback(
    ({ item }: { item: CrewFeedItem }) =>
      item.__typename === 'CrewSessionItem' ? (
        <SessionFeedStoryCard session={item.session} onReady={() => markReady(item.id)} onError={onError} />
      ) : null,
    [markReady, onError],
  );
  const avatar = (
    <UserAvatarToolbarActionView
      avatarName="Alex"
      onPress={noop}
      variant={selectByVariant(variant, { material: 'material', liquidGlass: 'glass' } as const)}
    />
  );
  const notifications = (
    <NotificationsToolbarActionView
      variant={selectByVariant(variant, { material: 'material', liquidGlass: 'glass' } as const)}
      unreadCount={0}
      onPress={noop}
    />
  );
  const chrome = (
    <HomeTopChromeView
      avatar={avatar}
      boardPill={boardPill}
      notifications={notifications}
      nativeRailHeader={
        nativeBarItems ? (
          <HomeNativeBarView
            onRail={onRail}
            avatar={avatar}
            accountItem={ACCOUNT_ITEM}
            boardPill={boardPill}
            notificationsItem={BELL_ITEM}
            onOpenSearch={noop}
            searchAccessibilityLabel={t('mobile.home.searchAction')}
            onHeightChange={setChromeHeight}
          />
        ) : undefined
      }
      onOpenSearch={noop}
      searchAccessibilityLabel={t('mobile.home.searchAction')}
      onHeightChange={setChromeHeight}
    />
  );
  return (
    <HomeView
      isAuthenticated={state !== 'signedOut'}
      feedItems={state === 'ready' ? ITEMS : NO_ITEMS}
      renderItem={renderItem}
      onViewableItemsChanged={onViewableItemsChanged}
      nativeRootHeader={nativeRootHeader}
      chromeHeight={chromeHeight}
      bottomInset={bottomInset}
      handleEndReached={noop}
      handleRefresh={noop}
      handleFindClimbers={noop}
      loadNextPage={noop}
      onSignIn={noop}
      boardControl={boardPill}
      feedVisible
      refreshing={false}
      feedReady
      requiresManualPage={false}
      chrome={chrome}
      header={
        <HomeHeaderView
          arrival={arrival}
          notices={notices}
          sections={sections}
          onCustomize={noop}
          heading={t('mobile.home.feedTitle')}
        />
      }
      feedOffline={{
        isOffline: state === 'offline',
        isBlocked: state === 'offline',
        reason: state === 'offline' ? 'offline' : null,
      }}
      feed={{
        isLoading: state === 'loading',
        isError: state === 'error',
        isFetchingNextPage: false,
        refetch: noop,
      }}
    />
  );
}
const stories: StoryModule = {
  title: 'Home / Feed',
  stories: {
    feed: {
      name: 'Sessions from the crew',
      layout: 'fullscreen',
      tab: 'home',
      readiness: 'explicit',
      render: (controls) => <HomeStory {...controls} />,
    },
    loading: {
      name: 'Loading activity',
      layout: 'fullscreen',
      tab: 'home',
      render: () => <HomeStory state="loading" />,
    },
    empty: { name: 'No recent activity', layout: 'fullscreen', tab: 'home', render: () => <HomeStory state="empty" /> },
    offline: {
      name: 'Offline without cached activity',
      layout: 'fullscreen',
      tab: 'home',
      render: () => <HomeStory state="offline" />,
    },
    error: {
      name: 'Activity failed to load',
      layout: 'fullscreen',
      tab: 'home',
      render: () => <HomeStory state="error" />,
    },
    signedOut: {
      name: 'Sign in to see the crew',
      layout: 'fullscreen',
      tab: 'home',
      render: () => <HomeStory state="signedOut" />,
    },
  },
};
export default stories;
