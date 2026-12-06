import { useState } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import type { StoryModule } from '../../dev/stories/types';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import type { DiscoverScopeWidth } from '../../lib/discover/discover-scope';
import { buildPlaylistSearchRows, buildRecentSearchRows, widerScopeWidth } from '../../lib/discover/playlist-search';
import { PlaylistSearchView, type PlaylistSearchListState } from './PlaylistSearchView';

const noop = () => {};
const STORY_BOARD = { boardType: 'kilter', layoutId: 1, name: null };
const STORY_WIDTHS = ['layout', 'brand', 'all'] as const;

function playlist(
  uuid: string,
  name: string,
  boardType: string,
  layoutId: number | null,
  creatorName: string,
  climbCount: number,
  icon: string,
  color: string,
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
    climbCount,
    creatorId: creatorName,
    creatorName,
    isGeneratedRecommendation: false,
  };
}

// Ranked as the server ranks "warm" from a Kilter Original: the layout first,
// then the rest of Kilter, then every other board.
const RESULTS = [
  playlist('a', 'Warm-up laps', 'kilter', 1, 'Sam', 24, 'flash', '#F0AE57'),
  playlist('b', 'Warmups before projects', 'kilter', 1, 'Lee', 12, 'flag', '#9C75D5'),
  playlist('c', 'Homewall warm-up', 'kilter', 8, 'Ana', 16, 'star', '#6CBAA3'),
  playlist('d', 'Mirror warm-ups', 'tension', 10, 'Jo', 18, 'mirror', '#5B8DEF'),
  playlist('e', 'Warm benchmarks', 'moonboard', 2, 'Kai', 30, 'flag', '#3E9C97'),
];
const CLIMBERS: PlaylistCreator[] = [
  { userId: 'warmupwill', displayName: 'warmupwill', avatarUrl: null, playlistCount: 3 },
  { userId: 'warmfingers', displayName: 'Warm Fingers', avatarUrl: null, playlistCount: 1 },
];

type StoryState = 'recents' | 'results' | 'empty';

function SearchStory({ state }: { state: StoryState }) {
  const { t } = useTranslation('playlists');
  const bottomInset = useStoryBottomInset();
  const [width, setWidth] = useState<DiscoverScopeWidth>(state === 'results' ? 'all' : 'layout');
  const query = state === 'recents' ? '' : state === 'results' ? 'warm' : 'campus ladder';
  const rows =
    state === 'recents'
      ? buildRecentSearchRows(['warm', 'crimps', 'warmupwill'])
      : state === 'results'
        ? buildPlaylistSearchRows(RESULTS, CLIMBERS)
        : [];
  const listState: PlaylistSearchListState =
    state === 'recents' ? { kind: 'hint' } : state === 'results' ? { kind: 'results' } : { kind: 'empty' };
  return (
    <>
      <Stack.Screen options={{ headerShown: true, headerTransparent: false, title: t('library.search.title') }} />
      <PlaylistSearchView
        searchText={query}
        onChangeText={noop}
        onSubmitEditing={noop}
        board={STORY_BOARD}
        width={width}
        widths={STORY_WIDTHS}
        onChangeWidth={setWidth}
        rows={rows}
        listState={listState}
        footer={null}
        query={query}
        widenTo={widerScopeWidth(width, STORY_WIDTHS)}
        onWiden={noop}
        onPressRecent={noop}
        onClearRecents={noop}
        onOpenPlaylist={noop}
        onOpenCreator={noop}
        onEndReached={noop}
        onRetry={noop}
        onRetryLoadMore={noop}
        bottomPadding={bottomInset}
        autoFocus={state === 'recents'}
      />
    </>
  );
}

const stories: StoryModule = {
  title: 'Discover / Playlist search',
  stories: {
    recents: {
      name: 'Before typing: recent searches',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      render: () => <SearchStory state="recents" />,
    },
    results: {
      name: 'Results on every board, yours first',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      render: () => <SearchStory state="results" />,
    },
    empty: {
      name: 'Nothing on your board: widen',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      render: () => <SearchStory state="empty" />,
    },
  },
};

export default stories;
