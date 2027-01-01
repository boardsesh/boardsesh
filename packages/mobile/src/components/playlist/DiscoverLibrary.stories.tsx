import { selectByVariant } from '../../theme/variants';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { CollapsingTopChromeView } from '../chrome/CollapsingTopChromeView';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { AngleToolbarActionView } from '../chrome/AngleToolbarActionView';
import { GlassActionToolbar } from '../chrome/GlassActionToolbar';
import { MaterialAngleButton } from '../chrome/MaterialAngleButton';
import { ChromeIconButton } from '../ChromeIconButton';
import { UserAvatarToolbarActionView } from '../user-drawer/UserAvatarToolbarActionView';
import { DiscoverCustomizeButton } from './DiscoverCustomizeButton';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { PlaylistStampProps } from '../../lib/playlists/playlist-stamp';
import { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PlaylistMixKind } from '@boardsesh/playlist-covers';
import type { StoryModule } from '../../dev/stories/types';
import { DiscoverLibraryView, type DiscoverLibraryViewProps } from './DiscoverLibraryView';
import { DiscoverScopeCapsule } from './DiscoverScopeCapsule';
import { DiscoverScopeLadder } from './DiscoverScopeLadder';
import { discoverLayoutLabel, type DiscoverScopeWidth } from '../../lib/discover/discover-scope';
import { discoverMutedLine } from '../../lib/discover/discover-hub-model';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { DISCOVER_STORY_COVER_CLIMBS } from '../../dev/fixtures/discover-covers';
import {
  playlistCoverRenderProps,
  resolvePlaylistCoverRender,
  type PlaylistCoverRender,
} from '../../lib/playlists/playlist-cover-board';
import { playlistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { DiscoverPlaylistCard, DiscoverPlaylistQuickTile, DiscoverSmartQuickTile } from './DiscoverPlaylistCard';
import { DiscoverQuickGrid, DiscoverQuickGridLink, type DiscoverQuickGridTile } from './DiscoverQuickGrid';
import { DiscoverSetterShelf } from './DiscoverSetterShelf';
import { PlaylistHeroCard } from './PlaylistHeroCard';
import { PlaylistShelf } from './PlaylistShelf';
import type { PlaylistCardTextSource } from './playlist-card-layout';

import { MaterialAppBarTitle } from '../chrome/MaterialAppBarTitle';
import { MaterialSearchAction, SearchToolbarAction } from '../chrome/SearchToolbarAction';
import { useTheme } from '../../providers/theme-provider';

const noop = () => {};

type StoryPlaylist = {
  uuid: string;
  name: string;
  color: string;
  icon?: string;
  /** A Boardsesh mix: its cover takes the kind's colour and emoji. */
  mixKind?: PlaylistMixKind;
  boardType: string;
  layoutId: number;
  grade?: string;
  by?: string;
  climbCount: number;
  /** Climbers other than the creator who saved it: the stamp's count. */
  saves?: number;
  /** Whose list: someone else's shows their face (the photo at this index, else a monogram), yours and Boardsesh's the count. */
  owner?: 'boardsesh' | 'you' | { photo: number | null };
};

// Kilter Homewall, as on the round-3 mocks: synced circuits keep Aurora's
// paint-chart colours (#0000FF, #FF0000, #FF8000), which the covers tame.
const HOMEWALL = { boardType: 'kilter', layoutId: 8 };
const TENSION_MIRROR = { boardType: 'tension', layoutId: 10 };
const MOON_2024 = { boardType: 'moonboard', layoutId: 3 };
/** "V3+ – V6": thin spaces round the dash when an end carries a "+". */
const CLASSICS_BAND = 'V3+\u2009–\u2009V6';

// The quick grid: saved first, then your own, then your smart lists.
const QUICK: StoryPlaylist[] = [
  { uuid: 'q1', name: 'aerobic hw 4x4', color: '#0000FF', ...HOMEWALL, climbCount: 16 },
  { uuid: 'q2', name: 'Try Harder', icon: '💪', color: '#8000FF', ...HOMEWALL, climbCount: 24 },
  { uuid: 'q3', name: 'my hw classics', color: '#FF8000', ...HOMEWALL, climbCount: 11 },
  { uuid: 'q5', name: 'warmups', color: '#0000FF', ...HOMEWALL, climbCount: 3 },
  { uuid: 'q6', name: 'Sunday sesh', icon: '🔥', color: '#FF0000', ...HOMEWALL, climbCount: 9 },
];

const MORE: StoryPlaylist[] = [
  {
    uuid: 'g1',
    name: 'Hidden Gems',
    mixKind: 'hidden-gems',
    color: '#9C27B0',
    ...HOMEWALL,
    grade: 'V1\u2009–\u2009V8+',
    by: '40°',
    climbCount: 50,
    saves: 1240,
    owner: 'boardsesh',
  },
  {
    uuid: 'g2',
    name: 'Fresh',
    mixKind: 'fresh',
    color: '#FBBF24',
    ...HOMEWALL,
    grade: 'V1–V8',
    by: '40°',
    climbCount: 50,
    saves: 86,
    owner: 'boardsesh',
  },
];

const POPULAR: StoryPlaylist[] = [
  {
    uuid: 'p1',
    name: 'Classics',
    color: '#FF8000',
    ...HOMEWALL,
    grade: CLASSICS_BAND,
    by: 'Marek Sotola',
    climbCount: 30,
    saves: 24,
    owner: { photo: 0 },
  },
  {
    uuid: 'p2',
    name: 'Kids',
    color: '#808080',
    ...HOMEWALL,
    grade: 'V0–V1',
    by: 'Brian Carlson',
    climbCount: 22,
    saves: 0,
    owner: { photo: null },
  },
  {
    uuid: 'p3',
    name: 'Power endurance',
    color: '#0000FF',
    ...HOMEWALL,
    grade: 'V4–V6',
    by: 'jwilder',
    climbCount: 18,
    saves: 9,
    owner: { photo: 1 },
  },
  {
    uuid: 'p4',
    name: 'TB2 Mirror Moves',
    color: '#DB2777',
    ...TENSION_MIRROR,
    grade: 'V4–V6',
    by: 'CompQueen',
    climbCount: 22,
    saves: 312,
    owner: { photo: 2 },
  },
  {
    uuid: 'p5',
    name: 'Comp sim',
    icon: '🏆',
    color: '#8000FF',
    ...HOMEWALL,
    grade: 'V5–V7',
    by: 'senderone',
    climbCount: 15,
    saves: 3,
    owner: 'you',
  },
];

const NEW: StoryPlaylist[] = [
  {
    uuid: 'n1',
    name: 'j',
    color: '#FF0000',
    ...HOMEWALL,
    grade: 'V0–V2',
    by: 'MH49X2',
    climbCount: 6,
    owner: { photo: null },
  },
  {
    uuid: 'n2',
    name: 'tension proj',
    color: '#0F9F8A',
    ...HOMEWALL,
    grade: 'V5–V7',
    by: 'MH49X2',
    climbCount: 8,
    owner: { photo: null },
  },
  // The widest band a 104pt card meets: it wraps at the largest text sizes (#8406).
  {
    uuid: 'n3',
    name: 'dream x4',
    color: '#047857',
    ...HOMEWALL,
    grade: 'V10–V14',
    by: 'MH49X2',
    climbCount: 4,
    owner: { photo: null },
  },
  // Your own: no face on the 104pt card, and its count has no room there.
  {
    uuid: 'n4',
    name: 'projects',
    color: '#2563EB',
    ...HOMEWALL,
    grade: 'V5–V9',
    by: 'MH49X2',
    climbCount: 7,
    saves: 2,
    owner: 'you',
  },
  {
    uuid: 'n5',
    name: 'crimp week',
    icon: '🤏',
    color: '#DB2777',
    ...HOMEWALL,
    grade: 'V4–V6',
    by: 'tonykk',
    climbCount: 10,
    owner: { photo: 0 },
  },
];

const MOON_POPULAR: StoryPlaylist[] = [
  {
    uuid: 'pm1',
    name: 'MoonBoard 2024 benchmarks',
    color: '#7855FF',
    ...MOON_2024,
    grade: 'V4–V7',
    by: 'WoodsBeast',
    climbCount: 30,
  },
];

const SETTERS = [
  { username: 'kilterjackie', climbCount: 471 },
  { username: 'jwilder', climbCount: 449 },
  { username: 'briancarlson', climbCount: 447 },
  { username: 'senderone', climbCount: 443 },
  { username: 'tonykk', climbCount: 427 },
];

const keyExtractor = (playlist: { uuid: string }) => playlist.uuid;
const LAYOUT_NAMES: Record<string, string> = {
  'kilter:8': 'Kilter Homewall',
  'tension:10': 'Tension 2 Mirror',
  'moonboard:3': 'MoonBoard 2024',
};
const STORY_BOARD = { boardType: 'kilter', layoutId: 8, name: null };
const STORY_MOONBOARD = { boardType: 'moonboard', layoutId: 3, name: null };
const STORY_WIDTHS = ['layout', 'brand', 'all'] as const;
function moonLayoutName(layoutId: number): string {
  return discoverLayoutLabel('moonboard', layoutId);
}
/** The climber's board in these stories: the Homewall 7x10 the cover climbs were set on. */
const STORY_COVER_BOARD = STORY_BOARDS['kilter-homewall-7x10'].board;
/**
 * Each story list's grade band as difficulty ids (10th and 90th percentile) on
 * the Aurora scale (13 V1, 16 V3, 18 V4, 20 V5, 22 V6, 24 V8, 27 V10, 31 V14),
 * matching its muted line, and the angle a Boardsesh mix names. A list left out
 * has no graded climbs: the colour cover.
 */
const STORY_GRADES: Readonly<Record<string, { band: readonly [number, number]; angle?: number }>> = {
  q1: { band: [18, 22] },
  q2: { band: [22, 27] },
  q3: { band: [16, 20] },
  q6: { band: [16, 24] },
  g1: { band: [13, 25], angle: 40 },
  g2: { band: [13, 24], angle: 40 },
  p1: { band: [17, 22] },
  p2: { band: [10, 13] },
  p3: { band: [18, 22] },
  p4: { band: [18, 22] },
  p5: { band: [20, 23] },
  n1: { band: [10, 15] },
  n2: { band: [20, 23] },
  n3: { band: [27, 31] },
  n4: { band: [20, 26] },
  n5: { band: [18, 22] },
  pm1: { band: [18, 23] },
};
function storyGradeProps(uuid: string, boardType: string) {
  const grades = STORY_GRADES[uuid];
  if (!grades) {
    return {};
  }
  const [low, high] = grades.band;
  return playlistCoverGradeProps(
    boardType,
    { p10Difficulty: low, p90Difficulty: high, gradedClimbCount: 20 },
    grades.angle,
  );
}
/**
 * A story playlist's grades and first cover climb, on the story board. No
 * climb fixture: the grades alone. No grades: the colour cover.
 */
function storyCoverProps(uuid: string, boardType: string) {
  return {
    ...storyGradeProps(uuid, boardType),
    ...playlistCoverRenderProps(
      resolvePlaylistCoverRender(boardType, DISCOVER_STORY_COVER_CLIMBS[uuid]?.[0], STORY_COVER_BOARD),
    ),
  };
}
const STORY_HERO_GRADES = playlistCoverGradeProps(
  'kilter',
  { p10Difficulty: 13, p90Difficulty: 22, gradedClimbCount: 50 },
  40,
);
const STORY_MOON_HERO_GRADES = playlistCoverGradeProps(
  'moonboard',
  { p10Difficulty: 18, p90Difficulty: 24, gradedClimbCount: 50 },
  40,
);
const STORY_HERO_COVERS: PlaylistCoverRender[] = (DISCOVER_STORY_COVER_CLIMBS['crowd-favorites-40'] ?? []).flatMap(
  (climb) => {
    const render = resolvePlaylistCoverRender('kilter', climb, STORY_COVER_BOARD);
    return render ? [render] : [];
  },
);
const NO_COVERS: PlaylistCoverRender[] = [];
type StoryState = DiscoverLibraryViewProps['emptyState'] | 'ladder' | 'allBoards';

/** A story card's stamp, the rule `playlistStampProps` applies to a real one. */
function storyStamp(item: StoryPlaylist, photos: readonly string[]): PlaylistStampProps {
  const count = item.saves && item.saves > 0 ? { stampSaveCount: item.saves } : {};
  const owner = item.owner;
  if (!owner || owner === 'boardsesh' || owner === 'you') {
    return count;
  }
  return {
    stampCreatorName: item.by,
    stampCreatorAvatarUrl: owner.photo != null ? (photos[owner.photo] ?? null) : null,
    ...count,
  };
}
/** The caption beside a grade cover drops the grades it prints, and a Boardsesh mix's angle its kicker says. */
function storyCaption(item: StoryPlaylist): { grade?: string; by?: string } {
  const graded = STORY_GRADES[item.uuid];
  if (!graded) {
    return { grade: item.grade, by: item.by };
  }
  return { by: item.owner === 'boardsesh' && graded.angle != null ? undefined : item.by };
}
const NO_PHOTOS: readonly string[] = [];

function DiscoverStory({ state = 'none', scrollY }: { state?: StoryState; scrollY?: number }) {
  const photos = useStoryPhotos();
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
  const cardText = useCallback(
    (item: StoryPlaylist): PlaylistCardTextSource => {
      const caption = storyCaption(item);
      const muted = discoverMutedLine({
        grade: caption.grade,
        byline: caption.by,
        boardLabel: LAYOUT_NAMES[`${item.boardType}:${item.layoutId}`],
        widened,
      });
      return { title: item.name, grade: muted.grade, detail: muted.detail };
    },
    [widened],
  );
  const renderCard = useCallback(
    (item: StoryPlaylist, size: 'small' | 'large') => {
      const text = cardText(item);
      return (
        <DiscoverPlaylistCard
          uuid={item.uuid}
          name={text.title}
          size={size}
          icon={item.icon}
          color={item.color}
          mixKind={item.mixKind}
          mutedGrade={text.grade}
          mutedDetail={text.detail}
          onOpen={noop}
          {...storyCoverProps(item.uuid, item.boardType)}
          {...storyStamp(item, photos ?? NO_PHOTOS)}
        />
      );
    },
    [cardText, photos],
  );
  const renderLarge = useCallback(({ item }: { item: StoryPlaylist }) => renderCard(item, 'large'), [renderCard]);
  const renderSmall = useCallback(({ item }: { item: StoryPlaylist }) => renderCard(item, 'small'), [renderCard]);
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
                  title="Liked Climbs"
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
                  icon="🛠️"
                  color="#9C27B0"
                  onOpen={noop}
                />
              ),
            },
            {
              key: 'climb-later',
              element: (
                <DiscoverSmartQuickTile
                  smartType="CLIMB_LATER"
                  title="Climb later"
                  icon="🔖"
                  color="#5B22F2"
                  onOpen={noop}
                />
              ),
            },
          ]
        : [
            ...QUICK.map((playlist) => ({
              key: playlist.uuid,
              element: (
                <DiscoverPlaylistQuickTile
                  uuid={playlist.uuid}
                  title={playlist.name}
                  icon={playlist.icon}
                  color={playlist.color}
                  onOpen={noop}
                  {...storyCoverProps(playlist.uuid, playlist.boardType)}
                />
              ),
            })),
            {
              key: 'climb-later',
              element: (
                <DiscoverSmartQuickTile
                  smartType="CLIMB_LATER"
                  title="Climb later"
                  icon="🔖"
                  color="#5B22F2"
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
      muted={{ grade: null, detail: null }}
      stampSaveCount={moon ? 41 : 2480}
      coverId="crowd-favorites-40"
      color="#D65A4F"
      mixKind="crowd-favorites"
      covers={moon ? NO_COVERS : STORY_HERO_COVERS}
      onOpen={noop}
      onPlay={noop}
      {...(moon ? STORY_MOON_HERO_GRADES : STORY_HERO_GRADES)}
    />
  );
  // Mount once the photos are on the phone, so a scrolled story's offset lands on the full shelves.
  if (!photos) {
    return <View style={[styles.fill, { backgroundColor: systemColors.background }]} />;
  }
  const popularItems = () => {
    if (moon) {
      return MOON_POPULAR;
    }
    if (widened) {
      return POPULAR;
    }
    return POPULAR.filter((item) => item.boardType === 'kilter');
  };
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
        initialScrollY={scrollY}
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
                <MaterialAngleButton
                  angle={40}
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
                  <AngleToolbarActionView
                    angle={40}
                    onPress={noop}
                    accessibilityLabel={tSession('mobile.angleSelector.buttonAria', { angle: 40 })}
                  />
                ) : null}
                <ChromeIconButton icon="plus" onPress={noop} accessibilityLabel={t('library.createFab.ariaLabel')} />
              </GlassActionToolbar>
            }
            rightActions={
              <GlassActionToolbar actionCount={nativeHeader ? 3 : 4}>
                <SearchToolbarAction onPress={noop} accessibilityLabel={t('library.search.open')} />
                {nativeHeader ? null : (
                  <AngleToolbarActionView
                    angle={40}
                    onPress={noop}
                    accessibilityLabel={tSession('mobile.angleSelector.buttonAria', { angle: 40 })}
                  />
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
                footer={moon ? null : <DiscoverQuickGridLink label={t('library.quickGrid.seeAll')} onPress={noop} />}
              />
              {hero}
              <PlaylistShelf
                title={t('library.sections.moreFromBoardsesh')}
                items={MORE}
                renderItem={renderLarge}
                keyExtractor={keyExtractor}
                cardText={cardText}
                hasMore={false}
                onEndReached={noop}
                cardSize="large"
              />
              <PlaylistShelf
                title={widened ? t('library.sections.popularEverywhere') : t('library.sections.popular')}
                actionLabel={t('library.allPlaylists.seeAll')}
                onActionPress={noop}
                items={popularItems()}
                renderItem={renderLarge}
                keyExtractor={keyExtractor}
                cardText={cardText}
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
                title={
                  widened
                    ? t('library.sections.settersOn', { board: 'Kilter Homewall' })
                    : t('library.sections.setters')
                }
                setters={SETTERS}
                loading={false}
                countLabel={(count) => `${count} climbs`}
                onOpen={noop}
              />
              {moon ? null : (
                <PlaylistShelf
                  title={widened ? t('library.sections.newEverywhere') : t('library.sections.new')}
                  actionLabel={t('library.allPlaylists.seeAll')}
                  onActionPress={noop}
                  items={NEW}
                  renderItem={renderSmall}
                  keyExtractor={keyExtractor}
                  cardText={cardText}
                  hasMore={false}
                  onEndReached={noop}
                  cardSize="small"
                />
              )}
            </>
          ) : undefined
        }
        footer={
          state === 'none' || state === 'ladder' || state === 'allBoards' ? (
            <DiscoverCustomizeButton title={t('library.customizeDiscover')} onPress={noop} />
          ) : null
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
    scrolled: {
      name: 'Scrolled to the shelves: faces and saves on the covers',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverStory scrollY={760} />,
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
const styles = StyleSheet.create({
  fill: { flex: 1 },
});
export default stories;
