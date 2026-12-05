import { selectByVariant } from '../../theme/variants';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { CollapsingTopChromeView } from '../chrome/CollapsingTopChromeView';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { GlassActionToolbar, GlassToolbarAction } from '../chrome/GlassActionToolbar';
import { ChromeIconButton } from '../ChromeIconButton';
import { UserAvatarToolbarActionView } from '../user-drawer/UserAvatarToolbarActionView';
import { Text } from '../Text';
import { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StoryModule } from '../../dev/stories/types';
import {
  DiscoverLibraryView,
  DiscoverSavedGrid,
  discoverGridItemStyle,
  type DiscoverLibraryViewProps,
} from './DiscoverLibraryView';
import { DiscoverScopeCapsule } from './DiscoverScopeCapsule';
import { DiscoverScopeLadder } from './DiscoverScopeLadder';
import { discoverLayoutLabel } from '../../lib/discover/discover-scope';
import { DiscoverPlaylistCard } from './DiscoverPlaylistCard';
import { PlaylistShelf } from './PlaylistShelf';

import { MaterialAppBarTitle } from '../chrome/MaterialAppBarTitle';
import { MaterialSearchAction, SearchToolbarAction } from '../chrome/SearchToolbarAction';
import { useTheme } from '../../providers/theme-provider';

const noop = () => {};
const PLAYLISTS = [
  { uuid: 'projects', name: 'Next session', climbCount: 18, icon: 'flag', color: '#9C75D5' },
  { uuid: 'warmup', name: 'Warm-up laps', climbCount: 24, icon: 'flash', color: '#F0AE57' },
  { uuid: 'crew', name: 'Friday crew', climbCount: 32, icon: 'people', color: '#6CBAA3' },
];
const keyExtractor = (playlist: { uuid: string }) => playlist.uuid;
const COMMUNITY = [
  { uuid: 'mirror', name: 'Mirror moves', climbCount: 18, icon: 'mirror', color: '#5B8DEF', board: 'Tension 2 Mirror' },
  { uuid: 'lee', name: "Lee's projects", climbCount: 11, icon: 'star', color: '#9C75D5', board: null },
  { uuid: 'volume', name: 'Sunday volume', climbCount: 30, icon: 'flash', color: '#3E9C97', board: null },
];
const STORY_BOARD = { boardType: 'kilter', layoutId: 1, name: null };
const STORY_MOONBOARD = { boardType: 'moonboard', layoutId: 3, name: null };
const STORY_WIDTHS = ['layout', 'brand', 'all'] as const;
function moonLayoutName(layoutId: number): string {
  return discoverLayoutLabel('moonboard', layoutId);
}
type StoryState = DiscoverLibraryViewProps['emptyState'] | 'ladder';

function DiscoverStory({ state = 'none' }: { state?: StoryState }) {
  const { t } = useTranslation('playlists');
  const { t: tSession } = useTranslation('session');
  const { t: tBoards } = useTranslation('boards');
  const { t: tSettings } = useTranslation('settings');
  const { systemColors, variant } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomInset = useStoryBottomInset();
  const nativeHeader = useNativeRootHeader();
  const [chromeHeight, setChromeHeight] = useState(insets.top + 56);
  const renderCommunity = useCallback(
    ({ item, index }: { item: (typeof COMMUNITY)[number]; index: number }) => (
      <DiscoverPlaylistCard
        uuid={item.uuid}
        name={item.name}
        climbCount={item.climbCount}
        icon={item.icon}
        color={item.color}
        variant="scroll"
        index={index}
        metaLabel={`Sam · ${item.climbCount} climbs`}
        boardLabel={state === 'ladder' ? null : item.board}
        onOpen={noop}
      />
    ),
    [state],
  );
  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <DiscoverLibraryView
        nativeRootHeader={nativeHeader}
        chromeHeight={chromeHeight}
        bottomInset={bottomInset}
        refreshing={false}
        onRefresh={noop}
        showSignInPrompt={false}
        onSignIn={noop}
        emptyState={state === 'ladder' ? 'none' : state}
        offlineReason="offline"
        effectiveOffline={state === 'offline'}
        onRetry={noop}
        onCreate={noop}
        chrome={
          <CollapsingTopChromeView
            presentation={selectByVariant(variant, {
              material: 'material',
              liquidGlass: nativeHeader ? 'native' : 'floating',
            } as const)}
            onHeightChange={setChromeHeight}
            materialActions={
              <>
                <UserAvatarToolbarActionView variant="material" onPress={noop} avatarUrl={null} avatarName="Alex" />
                <MaterialAppBarTitle title={t('bottomTabBar.discover')} subtitle="Kilter Original" onPress={noop} />
                <MaterialSearchAction onPress={noop} accessibilityLabel={t('library.search.open')} />
                <ChromeIconButton
                  icon="angle"
                  onPress={noop}
                  accessibilityLabel={tSession('mobile.angleSelector.buttonAria', { angle: 40 })}
                />
                <ChromeIconButton
                  icon="lightbulb"
                  onPress={noop}
                  accessibilityLabel={tSettings('ble.lighting.title')}
                />
              </>
            }
            leftActions={
              <GlassActionToolbar actionCount={nativeHeader ? 3 : 2}>
                <UserAvatarToolbarActionView variant="glass" onPress={noop} avatarUrl={null} avatarName="Alex" />
                {nativeHeader ? (
                  <GlassToolbarAction
                    onPress={noop}
                    accessibilityLabel={tSession('mobile.angleSelector.buttonAria', { angle: 40 })}
                  >
                    <Text>40°</Text>
                  </GlassToolbarAction>
                ) : null}
                <ChromeIconButton icon="plus" onPress={noop} accessibilityLabel={t('library.createFab.ariaLabel')} />
              </GlassActionToolbar>
            }
            rightActions={
              <GlassActionToolbar actionCount={nativeHeader ? 3 : 4}>
                <SearchToolbarAction onPress={noop} accessibilityLabel={t('library.search.open')} />
                {nativeHeader ? null : (
                  <GlassToolbarAction
                    onPress={noop}
                    accessibilityLabel={tSession('mobile.angleSelector.buttonAria', { angle: 40 })}
                  >
                    <Text>40°</Text>
                  </GlassToolbarAction>
                )}
                <ChromeIconButton icon="boards" onPress={noop} accessibilityLabel={tBoards('boardPill.switchHint')} />
                <ChromeIconButton
                  icon="lightbulb"
                  onPress={noop}
                  accessibilityLabel={tSettings('ble.lighting.title')}
                />
              </GlassActionToolbar>
            }
          >
            <DiscoverScopeCapsule
              board={state === 'ladder' ? STORY_MOONBOARD : STORY_BOARD}
              width={state === 'ladder' ? 'layout' : 'brand'}
              widths={STORY_WIDTHS}
              onChange={noop}
            />
          </CollapsingTopChromeView>
        }
        sections={
          state === 'none' || state === 'ladder' ? (
            <>
              {state === 'none' ? (
                <DiscoverSavedGrid onSeeAll={noop} otherBoardsCount={4} onOpenOtherBoards={noop}>
                  {PLAYLISTS.slice(0, 2).map((playlist, index) => (
                    <View key={playlist.uuid} style={discoverGridItemStyle}>
                      <DiscoverPlaylistCard
                        {...playlist}
                        variant="grid"
                        index={index}
                        onOpen={noop}
                        isPinned
                        onPin={noop}
                      />
                    </View>
                  ))}
                </DiscoverSavedGrid>
              ) : null}
              {state === 'none' ? (
                <PlaylistShelf
                  title={t('library.sections.following')}
                  items={COMMUNITY}
                  renderItem={renderCommunity}
                  keyExtractor={keyExtractor}
                  hasMore={false}
                  onEndReached={noop}
                  bylineLines={2}
                />
              ) : null}
              <PlaylistShelf
                title={t('library.sections.popularOn', { board: state === 'ladder' ? 'MoonBoard 2024' : 'Kilter' })}
                items={state === 'ladder' ? COMMUNITY.slice(1, 2) : COMMUNITY}
                renderItem={renderCommunity}
                keyExtractor={keyExtractor}
                hasMore={false}
                onEndReached={noop}
                bylineLines={state === 'ladder' ? 1 : 2}
              />
              {state === 'ladder' ? (
                <DiscoverScopeLadder
                  ladder={{
                    count: 1,
                    privatePlaylistCount: 3,
                    widen: [{ target: 'brand', layoutIds: [2, 5], moreLayouts: 0 }, { target: 'all' }],
                    showSetters: true,
                  }}
                  brandLabel="MoonBoard"
                  boardTypeIsMoonBoard
                  layoutName={moonLayoutName}
                  onWiden={noop}
                  onMakePublic={noop}
                />
              ) : null}
            </>
          ) : undefined
        }
      />
    </View>
  );
}
const stories: StoryModule = {
  title: 'Discover / Library',
  stories: {
    library: {
      name: 'Saved, widened to All Kilter',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory />,
    },
    ladder: {
      name: 'Few playlists on this board',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory state="ladder" />,
    },
    loading: {
      name: 'Loading the library',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory state="loading" />,
    },
    empty: {
      name: 'Build your first playlist',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory state="empty" />,
    },
    offline: {
      name: 'Library unavailable offline',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory state="offline" />,
    },
    error: {
      name: 'Retry loading the library',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory state="error" />,
    },
  },
};
const styles = StyleSheet.create({ fill: { flex: 1 } });
export default stories;
