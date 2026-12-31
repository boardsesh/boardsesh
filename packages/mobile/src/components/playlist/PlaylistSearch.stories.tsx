import { useCallback, useMemo, useState } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { useStoryArtReadiness } from '../../dev/stories/StoryPage';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { buildBrowseTiles, type BrowseBoard } from '../../lib/discover/playlist-browse';
import {
  availableSearchFilters,
  buildBrowseRows,
  buildRecentRows,
  buildResultRows,
  matchBoardBrand,
  type PlaylistSearchResults,
  type PlaylistSearchRow,
  type SearchFilter,
} from '../../lib/discover/playlist-search';
import type { StoredPlaylistSearchRecent } from '../../settings/types';
import { PlaylistSearchView, type PlaylistSearchListState } from './PlaylistSearchView';

const noop = () => {};

function storyBoard(fixture: string): BrowseBoard {
  const { board } = STORY_BOARDS[fixture];
  return { boardType: board.boardName, layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds };
}

const KILTER = storyBoard('kilter-original-12x12');
const TENSION = storyBoard('tension-2-mirror');

function playlist(
  uuid: string,
  name: string,
  boardType: string,
  layoutId: number,
  creatorName: string,
  icon: string,
  color: string,
  band: [number, number] | null,
  generated = false,
): DiscoverablePlaylist {
  return {
    id: uuid,
    uuid,
    boardType,
    layoutId,
    primaryLayoutId: layoutId,
    name,
    icon,
    color,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    climbCount: 12,
    creatorId: creatorName,
    creatorName,
    isGeneratedRecommendation: generated,
    gradeSummary: band ? { gradedClimbCount: 12, p10Difficulty: band[0], p90Difficulty: band[1] } : null,
  };
}

const CRIMPY = playlist('crimpy', 'Crimpy Warmups', 'kilter', 1, 'CrimpLord', '', '#7855FF', [16, 21]);
const TB2 = playlist('tb2', 'TB2 Crimps & Pinches 1', 'tension', 10, 'Test User', '🧗', '#DC2626', [18, 22]);
const MOON_STARTERS = playlist(
  'moon',
  'MoonBoard 2024 Starters',
  'moonboard',
  3,
  'WoodsBeast',
  '🌙',
  '#0891B2',
  [16, 21],
);
const CRIMP_LORD: PlaylistCreator = {
  userId: 'crimplord',
  displayName: 'CrimpLord',
  avatarUrl: null,
  playlistCount: 1,
};

// Boardsesh's lists for "moon": four per MoonBoard layout, as the nightly job names them.
const MOON_LAYOUTS = [
  { layoutId: 3, name: 'MoonBoard 2024' },
  { layoutId: 2, name: 'MoonBoard 2016' },
] as const;
const MIX_KINDS = [
  { prefix: 'Crowd Favorites', color: '#d65a4f', icon: '🔥' },
  { prefix: 'Hidden Gems', color: '#9C27B0', icon: '💎' },
  { prefix: 'Fresh', color: '#FBBF24', icon: '🌱' },
] as const;
const MOON_MIXES = MOON_LAYOUTS.flatMap(({ layoutId, name }) =>
  MIX_KINDS.flatMap((kind) =>
    [25, 40].map((angle) =>
      playlist(
        `${kind.prefix}-${layoutId}-${angle}`,
        `${kind.prefix} · ${name} @ ${angle}°`,
        'moonboard',
        layoutId,
        'Boardsesh',
        kind.icon,
        kind.color,
        null,
        true,
      ),
    ),
  ),
);

const RECENTS: StoredPlaylistSearchRecent[] = [
  {
    kind: 'playlist',
    uuid: 'power',
    name: 'Power Endurance Circuit',
    creatorName: 'DynoKing',
    color: '#DB2777',
    icon: '⚡',
  },
  { kind: 'climber', userId: 'flashqueen', displayName: 'FlashQueen', avatarUrl: null },
  { kind: 'query', query: 'moon' },
];

type StoryState = 'browse' | 'recents' | 'moon' | 'crimp' | 'mixes';

function storyResults(state: StoryState): PlaylistSearchResults {
  if (state === 'crimp') {
    return { playlists: [CRIMPY, TB2], creators: [CRIMP_LORD], mixes: [], mixCount: 0, boardMatch: null };
  }
  return {
    playlists: [MOON_STARTERS],
    creators: [],
    mixes: MOON_MIXES,
    mixCount: MOON_MIXES.length,
    boardMatch: matchBoardBrand('moon', ['kilter', 'tension', 'moonboard'], KILTER),
  };
}

const BROWSE_ART_KEYS = ['board:kilter:1', 'board:tension:10'];
const MOON_ART_KEYS = ['top:moonboard'];
const NO_ART_KEYS: readonly string[] = [];

function SearchStory({ state, onReady, onError }: { state: StoryState } & StoryRenderControls) {
  const { t } = useTranslation('playlists');
  const bottomInset = useStoryBottomInset();
  const resolveQuery = () => {
    if (state === 'moon' || state === 'mixes') {
      return 'moon' as const;
    }
    if (state === 'crimp') {
      return 'crimp' as const;
    }
    return '' as const;
  };
  const query = resolveQuery();
  const [filter, setFilter] = useState<SearchFilter>(state === 'mixes' ? 'mixes' : 'all');
  const results = useMemo(() => storyResults(state), [state]);
  const labels = useMemo(
    () => ({
      'crowd-favorites': t('library.smart.crowdFavorites.title'),
      'hidden-gems': t('library.smart.hiddenGems.title'),
      fresh: t('library.smart.freshMix.title'),
      shortSessions: t('library.search.shortSessions'),
    }),
    [t],
  );
  const rows = useMemo<readonly PlaylistSearchRow[]>(() => {
    if (state === 'browse') {
      return buildBrowseRows(buildBrowseTiles({ activeBoard: KILTER, myBoards: [TENSION], labels }));
    }
    if (state === 'recents') {
      return buildRecentRows(RECENTS);
    }
    return buildResultRows(filter, query, results, { boardType: 'kilter', layoutId: 1 });
  }, [state, labels, filter, query, results]);
  const resolveListState = (): PlaylistSearchListState => {
    if (state === 'browse') {
      return {
        kind: 'browse',
      };
    }
    if (state === 'recents') {
      return {
        kind: 'recents',
      };
    }
    return {
      kind: 'results',
    };
  };
  const listState: PlaylistSearchListState = resolveListState();
  const resolveArtKeys = () => {
    if (state === 'browse') {
      return BROWSE_ART_KEYS;
    }
    if (state === 'moon') {
      return MOON_ART_KEYS;
    }
    return NO_ART_KEYS;
  };
  const artKeys = resolveArtKeys();
  const onDisplayed = useStoryArtReadiness(artKeys, onReady);
  const onArtReadiness = useCallback(
    (key: string, readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        onDisplayed(key);
      }
      if (readiness === 'failed') {
        onError(new Error(`Board art failed for ${key}`));
      }
    },
    [onDisplayed, onError],
  );
  const openMixes = useCallback(() => setFilter('mixes'), []);
  return (
    <>
      <Stack.Screen options={{ headerShown: true, headerTransparent: false, title: t('library.search.title') }} />
      <PlaylistSearchView
        searchText={query}
        onChangeText={noop}
        onSubmitEditing={noop}
        onFocusField={noop}
        onBlurField={noop}
        rows={rows}
        listState={listState}
        footer={null}
        query={query}
        filters={availableSearchFilters(results)}
        filter={filter}
        onChangeFilter={setFilter}
        onPressTile={noop}
        onPressRecent={noop}
        onRemoveRecent={noop}
        onClearRecents={noop}
        onOpenPlaylist={noop}
        onOpenCreator={noop}
        onOpenBoard={noop}
        onOpenMixes={openMixes}
        onEndReached={noop}
        onRetry={noop}
        onRetryLoadMore={noop}
        bottomPadding={bottomInset}
        autoFocus={state === 'recents'}
        onArtReadiness={onArtReadiness}
      />
    </>
  );
}

const stories: StoryModule = {
  title: 'Discover / Playlist search',
  stories: {
    browse: {
      name: 'Before typing: Browse tiles',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <SearchStory state="browse" {...controls} />,
    },
    recents: {
      name: 'Field focused: recent searches and opens',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      render: (controls) => <SearchStory state="recents" {...controls} />,
    },
    resultsMoon: {
      name: '"moon": the board is the top result',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <SearchStory state="moon" {...controls} />,
    },
    resultsCrimp: {
      name: '"crimp": a playlist on top, climbers, other boards',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      render: (controls) => <SearchStory state="crimp" {...controls} />,
    },
    mixes: {
      name: '"moon": Boardsesh mixes by board',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      render: (controls) => <SearchStory state="mixes" {...controls} />,
    },
  },
};

export default stories;
