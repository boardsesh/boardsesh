import { selectByVariant } from '../../theme/variants';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { CollapsingTopChromeView } from '../chrome/CollapsingTopChromeView';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { GlassActionToolbar, GlassToolbarAction } from '../chrome/GlassActionToolbar';
import { ChromeIconButton } from '../ChromeIconButton';
import { UserAvatarToolbarActionView } from '../user-drawer/UserAvatarToolbarActionView';
import { Text } from '../Text';
import { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StoryModule } from '../../dev/stories/types';
import { DiscoverLibraryView, type DiscoverLibraryViewProps } from './DiscoverLibraryView';
import { DiscoverScopeCapsule } from './DiscoverScopeCapsule';
import { DiscoverScopeLadder } from './DiscoverScopeLadder';
import { discoverLayoutLabel, type DiscoverScopeWidth } from '../../lib/discover/discover-scope';
import { discoverMutedLine } from '../../lib/discover/discover-hub-model';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { DiscoverPlaylistCard, DiscoverPlaylistQuickTile, DiscoverSmartQuickTile } from './DiscoverPlaylistCard';
import { DiscoverQuickGrid, DiscoverQuickGridLink, type DiscoverQuickGridTile } from './DiscoverQuickGrid';
import { DiscoverSetterShelf } from './DiscoverSetterShelf';
import { PlaylistHeroCard } from './PlaylistHeroCard';
import { PlaylistShelf } from './PlaylistShelf';

import { MaterialAppBarTitle } from '../chrome/MaterialAppBarTitle';
import { MaterialSearchAction, SearchToolbarAction } from '../chrome/SearchToolbarAction';
import { useTheme } from '../../providers/theme-provider';

const noop = () => {};
const VIOLET = '#7855FF';
const TEAL = '#0F9F8A';

type StoryPlaylist = {
  uuid: string;
  name: string;
  color: string;
  icon?: string;
  boardType: string;
  layoutId: number;
  grade?: string;
  by?: string;
  climbCount: number;
};

const KILTER = { boardType: 'kilter', layoutId: 1 };
const TENSION_MIRROR = { boardType: 'tension', layoutId: 10 };
const MOON_2024 = { boardType: 'moonboard', layoutId: 3 };

// The quick grid: saved first, then your own, then your smart lists.
const QUICK: StoryPlaylist[] = [
  { uuid: 'q1', name: 'Power Endurance Circuit', color: VIOLET, ...KILTER, climbCount: 12 },
  { uuid: 'q2', name: 'Kilter Original faves', icon: '⭐', color: '#0891B2', ...KILTER, climbCount: 9 },
  { uuid: 'q3', name: 'Friday crew', color: TEAL, ...KILTER, climbCount: 6 },
  { uuid: 'q4', name: 'Warm-up laps', color: '#2563EB', ...KILTER, climbCount: 9 },
  { uuid: 'q5', name: 'Kilter Original projects', icon: '🔥', color: '#B86BFF', ...KILTER, climbCount: 10 },
];

const MORE: StoryPlaylist[] = [
  {
    uuid: 'g1',
    name: 'Hidden Gems',
    icon: '💎',
    color: '#9C27B0',
    ...KILTER,
    grade: 'V4–V7',
    by: '40°',
    climbCount: 50,
  },
  { uuid: 'g2', name: 'Fresh', icon: '🌱', color: '#FBBF24', ...KILTER, grade: 'V3–V6', by: '40°', climbCount: 50 },
];

const POPULAR: StoryPlaylist[] = [
  { uuid: 'p1', name: 'Sunday Projects', color: TEAL, ...KILTER, grade: 'V7–V8', by: 'PowerPinch', climbCount: 14 },
  {
    uuid: 'p2',
    name: 'TB2 Mirror Moves',
    color: '#DB2777',
    ...TENSION_MIRROR,
    grade: 'V4–V6',
    by: 'CompQueen',
    climbCount: 22,
  },
  {
    uuid: 'p3',
    name: 'Flash Pyramid V3-V5',
    color: '#047857',
    ...KILTER,
    grade: 'V3–V5',
    by: 'FlashQueen',
    climbCount: 15,
  },
];

const NEW: StoryPlaylist[] = [
  { uuid: 'n1', name: 'Crimpy Warmups', color: VIOLET, ...KILTER, grade: 'V2–V3', by: 'CrimpLord', climbCount: 10 },
  {
    uuid: 'n2',
    name: 'Heel Hook Heaven',
    color: '#DB2777',
    ...KILTER,
    grade: 'V5–V7',
    by: 'SpiderMonkey',
    climbCount: 8,
  },
  {
    uuid: 'n3',
    name: 'Power Endurance Circuit',
    color: TEAL,
    ...KILTER,
    grade: 'V4–V6',
    by: 'DynoKing',
    climbCount: 12,
  },
];

const MOON_POPULAR: StoryPlaylist[] = [
  {
    uuid: 'pm1',
    name: 'MoonBoard 2024 benchmarks',
    color: VIOLET,
    ...MOON_2024,
    grade: 'V4–V7',
    by: 'WoodsBeast',
    climbCount: 30,
  },
];

const SETTERS = [
  { username: 'CrimpLord', climbCount: 8 },
  { username: 'DynoKing', climbCount: 12 },
  { username: 'FlashQueen', climbCount: 10 },
  { username: 'PowerPinch', climbCount: 15 },
  { username: 'SpiderMonkey', climbCount: 10 },
];

const keyExtractor = (playlist: { uuid: string }) => playlist.uuid;
const LAYOUT_NAMES: Record<string, string> = {
  'kilter:1': 'Kilter Original',
  'tension:10': 'Tension 2 Mirror',
  'moonboard:3': 'MoonBoard 2024',
};
const STORY_BOARD = { boardType: 'kilter', layoutId: 1, name: null };
const STORY_MOONBOARD = { boardType: 'moonboard', layoutId: 3, name: null };
const STORY_WIDTHS = ['layout', 'brand', 'all'] as const;
function moonLayoutName(layoutId: number): string {
  return discoverLayoutLabel('moonboard', layoutId);
}
function storyThumbnailBoard(fixture: string) {
  const { board } = STORY_BOARDS[fixture];
  return { boardType: board.boardName, layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds };
}
type StoryState = DiscoverLibraryViewProps['emptyState'] | 'ladder' | 'allBoards';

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
  const widened = state === 'allBoards';
  const scopeWidth: DiscoverScopeWidth = widened ? 'all' : 'layout';
  const renderCard = useCallback(
    (item: StoryPlaylist, index: number, size: 'small' | 'large') => {
      const muted = discoverMutedLine({
        grade: item.grade,
        byline: item.by,
        boardLabel: LAYOUT_NAMES[`${item.boardType}:${item.layoutId}`],
        widened,
      });
      return (
        <DiscoverPlaylistCard
          uuid={item.uuid}
          name={item.name}
          size={size}
          icon={item.icon}
          color={item.color}
          boardType={item.boardType}
          layoutId={item.layoutId}
          index={index}
          mutedGrade={muted.grade}
          mutedDetail={muted.detail}
          onOpen={noop}
        />
      );
    },
    [widened],
  );
  const renderLarge = useCallback(
    ({ item, index }: { item: StoryPlaylist; index: number }) => renderCard(item, index, 'large'),
    [renderCard],
  );
  const renderSmall = useCallback(
    ({ item, index }: { item: StoryPlaylist; index: number }) => renderCard(item, index, 'small'),
    [renderCard],
  );
  const moon = state === 'ladder';
  const quickTiles = useMemo<DiscoverQuickGridTile[]>(
    () =>
      moon
        ? [
            {
              key: 'five',
              element: (
                <DiscoverSmartQuickTile
                  smartType="FIVE_STARS"
                  title="Five Stars"
                  countLabel="1,073 climbs"
                  icon="⭐"
                  color="#FBBF24"
                  onOpen={noop}
                />
              ),
            },
            {
              key: 'mine',
              element: (
                <DiscoverSmartQuickTile
                  smartType="CREATED_CLIMBS"
                  title="My climbs"
                  countLabel="0 climbs"
                  icon="🛠️"
                  color="#9C27B0"
                  onOpen={noop}
                />
              ),
            },
            {
              key: 'liked',
              element: (
                <DiscoverSmartQuickTile
                  smartType="LIKED_CLIMBS"
                  title="Liked Climbs"
                  countLabel="0 climbs"
                  icon="❤️"
                  color="#EC4899"
                  onOpen={noop}
                />
              ),
            },
          ]
        : [
            ...QUICK.map((playlist, index) => ({
              key: playlist.uuid,
              element: (
                <DiscoverPlaylistQuickTile
                  uuid={playlist.uuid}
                  title={playlist.name}
                  countLabel={`${playlist.climbCount} climbs`}
                  icon={playlist.icon}
                  color={playlist.color}
                  boardType={playlist.boardType}
                  layoutId={playlist.layoutId}
                  index={index}
                  onOpen={noop}
                />
              ),
            })),
            {
              key: 'five',
              element: (
                <DiscoverSmartQuickTile
                  smartType="FIVE_STARS"
                  title="Five Stars"
                  countLabel="1,073 climbs"
                  icon="⭐"
                  color="#FBBF24"
                  onOpen={noop}
                />
              ),
            },
          ],
    [moon],
  );
  const hero = (
    <PlaylistHeroCard
      title="Crowd Favorites"
      eyebrow={t('library.sections.madeByBoardsesh')}
      muted={{ grade: moon ? 'V4–V8' : 'V3–V7', detail: '40°' }}
      color="#D65A4F"
      boardType={moon ? 'moonboard' : 'kilter'}
      layoutId={moon ? 3 : 1}
      board={storyThumbnailBoard(moon ? 'moonboard-2024' : 'kilter-original-12x12')}
      onOpen={noop}
      onPlay={noop}
    />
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
        emptyState={state === 'ladder' || state === 'allBoards' ? 'none' : state}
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
          />
        }
        controlRow={
          <DiscoverScopeCapsule
            board={moon ? STORY_MOONBOARD : STORY_BOARD}
            width={scopeWidth}
            widths={STORY_WIDTHS}
            onChange={noop}
          />
        }
        sections={
          state === 'none' || state === 'ladder' || state === 'allBoards' ? (
            <>
              <DiscoverQuickGrid
                tiles={quickTiles}
                footer={
                  moon ? null : (
                    <DiscoverQuickGridLink label={t('library.savedOtherBoards', { count: 3 })} onPress={noop} />
                  )
                }
              />
              {hero}
              <PlaylistShelf
                title={t('library.sections.moreFromBoardsesh')}
                items={MORE}
                renderItem={renderLarge}
                keyExtractor={keyExtractor}
                hasMore={false}
                onEndReached={noop}
                cardSize="large"
              />
              <PlaylistShelf
                title={
                  widened
                    ? t('library.sections.popularEverywhere')
                    : t('library.sections.popularOn', { board: moon ? 'MoonBoard 2024' : 'Kilter Original' })
                }
                items={moon ? MOON_POPULAR : widened ? POPULAR : POPULAR.filter((item) => item.boardType === 'kilter')}
                renderItem={renderLarge}
                keyExtractor={keyExtractor}
                hasMore={false}
                onEndReached={noop}
                cardSize="large"
              />
              {moon ? (
                <DiscoverScopeLadder
                  ladder={{
                    count: 1,
                    privatePlaylistCount: 3,
                    widen: [{ target: 'brand', layoutIds: [2, 5], moreLayouts: 0 }, { target: 'all' }],
                  }}
                  brandLabel="MoonBoard"
                  boardTypeIsMoonBoard
                  layoutName={moonLayoutName}
                  onWiden={noop}
                  onMakePublic={noop}
                />
              ) : null}
              <DiscoverSetterShelf
                title={t('library.sections.settersOn', { board: moon ? 'MoonBoard 2024' : 'Kilter Original' })}
                setters={SETTERS}
                loading={false}
                countLabel={(count) => `${count} climbs`}
                onOpen={noop}
              />
              {moon ? null : (
                <PlaylistShelf
                  title={
                    widened
                      ? t('library.sections.newEverywhere')
                      : t('library.sections.newOn', { board: 'Kilter Original' })
                  }
                  items={NEW}
                  renderItem={renderSmall}
                  keyExtractor={keyExtractor}
                  hasMore={false}
                  onEndReached={noop}
                  cardSize="small"
                />
              )}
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
      name: 'Your playlists, the pick and the shelves',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory />,
    },
    allBoards: {
      name: 'Widened to All boards',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory state="allBoards" />,
    },
    ladder: {
      name: 'MoonBoard: few playlists on this board',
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
