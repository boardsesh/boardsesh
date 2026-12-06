import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { useNavigation } from 'expo-router';
import type { Climb } from '@boardsesh/queue';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import { useTranslation } from 'react-i18next';
import { useStoryBoardFixture } from '../../dev/stories/story-board-fixture';
import { StoryClimbArtObserverProvider, StoryClimbRow } from '../../dev/stories/StoryClimbRow';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { toQueueClimbs, toSchemaClimb } from '../../lib/climb-types';
import { PlaylistDetailPresentation } from './PlaylistDetailPresentation';
import { PlaylistCreatorRow } from './PlaylistCreatorRow';
import { PlaylistSaveButton } from './PlaylistSaveButton';
import { PublicPlaylistsShelf } from './PublicPlaylistsShelf';
const noop = () => {};
const identity = (children: ReactNode) => children;
const assetId = (climb: Climb) => climb.uuid;
const SAM = { userId: 'story-sam', displayName: 'Sam', avatarUrl: null };

function moreBySam(): DiscoverablePlaylist[] {
  const base = { createdAt: '2026-11-01', updatedAt: '2026-11-20', creatorId: SAM.userId, creatorName: 'Sam' };
  return [
    {
      ...base,
      id: '1',
      uuid: 'story-more-1',
      boardType: 'kilter',
      layoutId: 1,
      layoutName: 'Kilter Board Original',
      name: 'Crimp city',
      color: '#7654A3',
      icon: '🦾',
      climbCount: 22,
      isGeneratedRecommendation: false,
    },
    {
      ...base,
      id: '2',
      uuid: 'story-more-2',
      boardType: 'tension',
      layoutId: 10,
      layoutName: 'Tension Board 2 Mirror',
      name: 'Slab feet',
      color: '#6CBAA3',
      icon: '🦶',
      climbCount: 18,
      isGeneratedRecommendation: false,
    },
    {
      ...base,
      id: '3',
      uuid: 'story-more-3',
      boardType: 'kilter',
      layoutId: 1,
      layoutName: 'Kilter Board Original',
      name: 'Warm-up laps',
      color: '#F0AE57',
      icon: '🌱',
      climbCount: 24,
      isGeneratedRecommendation: false,
    },
  ];
}

/** Someone else's public playlist (#8387): "by Sam ›", "Saved by 12", Save next to Play, More by Sam. */
function OthersPlaylistStory(controls: StoryRenderControls) {
  const [isSaved, setIsSaved] = useState(false);
  const { t } = useTranslation('playlists');
  const toggle = useCallback(() => setIsSaved((saved) => !saved), []);
  const actions = useCallback(
    (collapsed: boolean) => <PlaylistSaveButton isSaved={isSaved} onToggle={toggle} collapsed={collapsed} />,
    [isSaved, toggle],
  );
  const savedCount = 12 + (isSaved ? 1 : 0);
  return (
    <PlaylistStory
      {...controls}
      name="Tuesday power"
      color="#C8553D"
      icon="🔥"
      description="Short, steep and crimpy. Run it before you project."
      savedLabel={t('save.savedCount', { count: savedCount })}
      actions={actions}
      creatorSlot={<PlaylistCreatorRow creator={SAM} />}
      footerSlot={
        <PublicPlaylistsShelf
          title={t('save.moreBy', { name: SAM.displayName })}
          playlists={moreBySam()}
          loading={false}
          isLoadingMore={false}
          hasMore={false}
          onEndReached={noop}
        />
      }
    />
  );
}

type PlaylistStoryProps = StoryRenderControls & {
  name?: string;
  color?: string;
  icon?: string;
  description?: string;
  savedLabel?: string;
  actions?: (collapsed: boolean) => ReactNode;
  creatorSlot?: ReactNode;
  footerSlot?: ReactNode;
};

function PlaylistStory({
  onReady,
  onError,
  name = 'Friday projects',
  color = '#7654A3',
  icon = 'flag',
  description = 'A few moves worth coming back for.',
  savedLabel,
  actions,
  creatorSlot,
  footerSlot,
}: PlaylistStoryProps) {
  const fixture = useStoryBoardFixture();
  const CLIMBS = useMemo(() => toQueueClimbs(fixture.climbs.slice(0, 3)), [fixture]);
  const { onDisplayed, onViewableItemsChanged } = useVisibleArtReadiness(assetId, onReady);
  const { t } = useTranslation('playlists');
  const navigation = useNavigation();
  const setHeaderOptions = useCallback(
    (options: Record<string, unknown>) => navigation.setOptions(options),
    [navigation],
  );
  const bottomInset = useStoryBottomInset();
  const renderItem = useCallback(({ item }: { item: Climb }) => <StoryClimbRow climb={toSchemaClimb(item)} />, []);
  return (
    <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
      <PlaylistDetailPresentation
        hero={{ name, climbCount: CLIMBS.length, color, icon, description, savedLabel }}
        actions={actions}
        creatorSlot={creatorSlot}
        footerSlot={footerSlot}
        climbs={CLIMBS}
        renderBoard={null}
        isLoading={false}
        isFetchingNextPage={false}
        hasNextPage={false}
        fetchNextPage={noop}
        onActivateClimb={noop}
        emptyMessage={t('library.empty.title')}
        onQueueAll={noop}
        renderItem={renderItem}
        onViewableItemsChanged={onViewableItemsChanged}
        isDragging={false}
        listPaddingBottom={bottomInset + 24}
        onBack={noop}
        setHeaderOptions={setHeaderOptions}
        wrapList={identity}
        loadingRows={null}
      />
    </StoryClimbArtObserverProvider>
  );
}
const stories: StoryModule = {
  title: 'Discover / Playlist',
  stories: {
    populated: {
      name: 'Climbs for the next session',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <PlaylistStory {...controls} />,
    },
    others: {
      name: "Someone else's playlist: by, Saved by, Save and More by",
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <OthersPlaylistStory {...controls} />,
    },
  },
};
export default stories;
