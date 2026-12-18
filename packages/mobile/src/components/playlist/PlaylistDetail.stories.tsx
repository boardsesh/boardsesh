import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { useNavigation } from 'expo-router';
import type { Climb } from '@boardsesh/queue';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { DiscoverablePlaylist, Playlist } from '@boardsesh/graphql/operations/playlists';
import { useTranslation } from 'react-i18next';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { cppProjectsPlaylist } from '../../dev/fixtures/cpp-playlist';
import {
  StoryBoardFixtureContext,
  useStoryBoardFixture,
  type StoryBoardPresentation,
} from '../../dev/stories/story-board-fixture';
import { StoryClimbArtObserverProvider, StoryClimbRow } from '../../dev/stories/StoryClimbRow';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useVisibleArtReadiness } from '../../dev/stories/use-visible-art-readiness';
import { toQueueClimbs, toSchemaClimb } from '../../lib/climb-types';
import { playlistDetailCoverCandidates } from '../../lib/playlists/playlist-detail-cover';
import { PlaylistDetailPresentation } from './PlaylistDetailPresentation';
import { PlaylistCreatorRow } from './PlaylistCreatorRow';
import { PlaylistSaveButton } from './PlaylistSaveButton';
import { PublicPlaylistsShelf } from './PublicPlaylistsShelf';
import { GlassIconButton } from '../GlassIconButton';
import { useConfirm } from '../../providers/dialog-provider';
import { useTheme } from '../../providers/theme-provider';
import { shareLink } from '../../lib/share-link';
import { playlistShareMessage } from '../../lib/playlists/playlist-share-message';
import { playlistCoverGradeProps, type PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import type { PlaylistPageStamp } from './PlaylistPageHeader';
import { PlaylistOwnerToolbar } from './PlaylistOwnerToolbar';
import { PlaylistPublishNudgeCardView } from './PlaylistPublishNudgeCard';
import { useNativeGlass } from '../../hooks/use-native-glass';
import { iosSystemColors } from '../../theme/ios-colors';
const noop = () => {};
const identity = (children: ReactNode) => children;
const assetId = (climb: Climb) => climb.uuid;
const SAM = { userId: 'story-sam', displayName: 'Sam', avatarUrl: null };

/**
 * Real Kilter Homewall 7x10 climbs at 40° (Lightest Pair of Shorts, Guessing
 * Games, modern love): the rows and, through the same walk the screen runs,
 * the cover, drawn on the climber's Homewall.
 */
const HOMEWALL: StoryBoardPresentation = { ...STORY_BOARDS['kilter-homewall-7x10'], label: 'Kilter Homewall 7x10' };
const HOMEWALL_CLIMBS = toQueueClimbs(HOMEWALL.climbs.slice(0, 3));
const HOMEWALL_COVER = playlistDetailCoverCandidates(HOMEWALL_CLIMBS, 'kilter', HOMEWALL.board);
const NO_CLIMBS: Climb[] = [];

/** Real Tension Board 2 Mirror climbs: a square board on the page header. */
const TENSION: StoryBoardPresentation = { ...STORY_BOARDS['tension-2-mirror'], label: 'Tension Board 2 Mirror' };
const TENSION_CLIMBS = toQueueClimbs(TENSION.climbs.slice(0, 3));
const TENSION_COVER = playlistDetailCoverCandidates(TENSION_CLIMBS, 'tension', TENSION.board);
/** Real Tension Board 2 Mirror climbs on the 16 wide by 12 high board: the widest plate the header draws. */
const TENSION_WIDE: StoryBoardPresentation = {
  ...STORY_BOARDS['tension-2-mirror-16x12'],
  label: 'Tension Board 2 Mirror 16x12',
};
const TENSION_WIDE_CLIMBS = toQueueClimbs(TENSION_WIDE.climbs.slice(0, 3));
const TENSION_WIDE_COVER = playlistDetailCoverCandidates(TENSION_WIDE_CLIMBS, 'tension', TENSION_WIDE.board);
/** 7A to 7C on Tension's scale. */
const TENSION_GRADE = playlistCoverGradeProps('tension', { p10Difficulty: 18, p90Difficulty: 23, gradedClimbCount: 3 });
/** V0 to V2: the lightest gradient, where the white type and the stamp need their contrast most. */
const LOW_GRADE = playlistCoverGradeProps('kilter', { p10Difficulty: 10, p90Difficulty: 13, gradedClimbCount: 3 });

type StoryBoard = { presentation: StoryBoardPresentation; climbs: Climb[]; cover: typeof HOMEWALL_COVER };
const HOMEWALL_BOARD: StoryBoard = { presentation: HOMEWALL, climbs: HOMEWALL_CLIMBS, cover: HOMEWALL_COVER };
const TENSION_BOARD: StoryBoard = { presentation: TENSION, climbs: TENSION_CLIMBS, cover: TENSION_COVER };
const TENSION_WIDE_BOARD: StoryBoard = {
  presentation: TENSION_WIDE,
  climbs: TENSION_WIDE_CLIMBS,
  cover: TENSION_WIDE_COVER,
};
/** V3 to V8 on Tension's scale: a range that stacks beside a narrowed column. */
const TENSION_WIDE_GRADE = playlistCoverGradeProps('tension', {
  p10Difficulty: 16,
  p90Difficulty: 24,
  gradedClimbCount: 3,
});

/** Someone else's list on the page header: Sam's monogram (no photo), the name, and 12 saves. */
const SAM_STAMP: PlaylistPageStamp = {
  creatorName: 'Sam',
  creatorAvatarUrl: null,
  creatorUserId: SAM.userId,
  saveCount: 12,
};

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

/** Someone else's public playlist (#8387): the cover, "by Sam", "Saved by 12", Save next to Play, More by Sam. */
function OthersPlaylistStory({
  board,
  coverGrade,
  ...controls
}: StoryRenderControls & { board?: StoryBoard; coverGrade?: PlaylistCoverGradeProps }) {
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
      coverId="story-tuesday-power"
      name="Tuesday power"
      color="#C8553D"
      icon="🔥"
      description="Short, steep and crimpy. Run it before you project."
      savedLabel={t('save.savedCount', { count: savedCount })}
      stamp={{ ...SAM_STAMP, saveCount: savedCount }}
      board={board}
      coverGrade={coverGrade}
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

/** The owner's own playlist as the share button and the card read it. */
function ownPlaylist(isPublic: boolean): Playlist {
  return {
    id: 'story-own',
    uuid: `story-own-${isPublic ? 'public' : 'private'}`,
    boardType: 'kilter',
    layoutId: 1,
    layoutName: 'Kilter Board Original',
    name: 'Tuesday power',
    isPublic,
    climbCount: 14,
    createdAt: '2026-11-01',
    updatedAt: '2026-11-20',
    followerCount: 0,
    isFollowedByMe: false,
    isPinnedByMe: true,
    userRole: 'owner',
    gradeSummary: { gradedClimbCount: 14, p10Difficulty: 16, p90Difficulty: 20 },
  };
}

/**
 * The header Share as `PlaylistShareButton` draws and words it, without its
 * server write: the story root has no query client or toast. Private, it asks
 * the same one-line question first; yes opens the real share sheet.
 */
function StoryShareButton({ playlist, iconColor }: { playlist: Playlist; iconColor?: string }) {
  const { t } = useTranslation('playlists');
  const { t: tBoards } = useTranslation('boards');
  const { systemColors } = useTheme();
  const confirm = useConfirm();
  const onPress = useCallback(async () => {
    if (!playlist.isPublic) {
      const yes = await confirm({
        title: t('share.makePublic.title'),
        confirmLabel: t('share.makePublic.confirm'),
        cancelLabel: t('share.makePublic.cancel'),
      });
      if (!yes) {
        return;
      }
    }
    const message = playlistShareMessage(t, playlist, {
      gradeFormat: 'v-grade',
      sprayKindLabel: tBoards('mobile.boardDetail.spray.kind'),
    });
    await shareLink({ url: `https://www.boardsesh.com/playlists/${playlist.uuid}`, message });
  }, [playlist, confirm, t, tBoards]);
  return (
    <GlassIconButton
      iconName="share"
      iconColor={iconColor ?? systemColors.label}
      onPress={() => void onPress()}
      accessibilityLabel={t('detail.share')}
      fallbackColor={systemColors.fill}
    />
  );
}

/**
 * Your own playlist (#8387 slice 4): Share beside the owner toolbar. Private,
 * the "Share it?" card sits at the top and Share asks to make it public first;
 * public, Share opens the share sheet with "Tuesday power: 14 climbs, V3–V5,
 * Kilter Original".
 */
const OWN_SAVES = 24;

function OwnPlaylistStory({ isPublic, ...controls }: StoryRenderControls & { isPublic: boolean }) {
  const { t } = useTranslation('playlists');
  const playlist = useMemo(() => ownPlaylist(isPublic), [isPublic]);
  const nativeGlass = useNativeGlass();
  const actions = useCallback(
    (collapsed: boolean) => (
      <>
        <StoryShareButton
          playlist={playlist}
          iconColor={!collapsed && nativeGlass ? iosSystemColors.white : undefined}
        />
        <PlaylistOwnerToolbar isPinned onTogglePin={noop} onEdit={noop} onDelete={noop} />
      </>
    ),
    [playlist, nativeGlass],
  );
  return (
    <PlaylistStory
      {...controls}
      coverId={playlist.uuid}
      name={playlist.name}
      climbCount={playlist.climbCount}
      color="#C8553D"
      icon="🔥"
      description="Short, steep and crimpy. Run it before you project."
      actions={actions}
      // Public, 24 other climbers saved it: the stamp shows the count alone.
      savedLabel={isPublic ? t('save.savedCount', { count: OWN_SAVES }) : undefined}
      stamp={isPublic ? { saveCount: OWN_SAVES } : undefined}
      noticeSlot={
        isPublic ? null : <PlaylistPublishNudgeCardView name={playlist.name} onMakePublic={noop} onNotNow={noop} />
      }
    />
  );
}

/** The story list's grade band, V3 to V8 on Kilter's scale: the cover's gradient and range. */
const STORY_COVER_GRADE = playlistCoverGradeProps('kilter', {
  p10Difficulty: 16,
  p90Difficulty: 24,
  gradedClimbCount: 3,
});

type PlaylistStoryProps = StoryRenderControls & {
  coverId: string;
  name: string;
  color: string;
  icon?: string;
  description?: string;
  /** No climbs: the list is empty and the cover draws its colour. */
  empty?: boolean;
  savedLabel?: string;
  /** The hero's count; the story draws three rows whatever it says. */
  climbCount?: number;
  actions?: (collapsed: boolean) => ReactNode;
  creatorSlot?: ReactNode;
  noticeSlot?: ReactNode;
  footerSlot?: ReactNode;
  /** The page header's stamp. */
  stamp?: PlaylistPageStamp;
  /** The rows' and the cover's board: the Homewall 7x10 when unset. */
  board?: StoryBoard;
  /** The cover's grade band: V3 to V8 on Kilter when unset. */
  coverGrade?: PlaylistCoverGradeProps;
};

function PlaylistStory({
  onReady,
  onError,
  coverId,
  name,
  color,
  icon,
  description,
  empty = false,
  savedLabel,
  climbCount,
  actions,
  creatorSlot,
  noticeSlot,
  footerSlot,
  stamp,
  board = HOMEWALL_BOARD,
  coverGrade = STORY_COVER_GRADE,
}: PlaylistStoryProps) {
  const climbs = empty ? NO_CLIMBS : board.climbs;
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
    <StoryBoardFixtureContext.Provider value={board.presentation}>
      <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
        <PlaylistDetailPresentation
          hero={{
            coverId,
            name,
            climbCount: climbCount ?? climbs.length,
            color,
            icon,
            description,
            savedLabel,
            stamp,
            coverCandidates: empty ? undefined : board.cover,
            coverGrade: empty ? undefined : coverGrade,
          }}
          actions={actions}
          creatorSlot={creatorSlot}
          noticeSlot={noticeSlot}
          footerSlot={footerSlot}
          climbs={climbs}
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
    </StoryBoardFixtureContext.Provider>
  );
}
export function CppProjectsStory(controls: StoryRenderControls) {
  const presentation = useStoryBoardFixture();
  const { t } = useTranslation('common');
  const title = t('mobile.settings.climbList.samplePlaylistOne');
  const playlist = useMemo(() => cppProjectsPlaylist(presentation, title), [presentation, title]);
  return <PlaylistStory {...controls} {...playlist} />;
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
      render: (controls) => (
        <PlaylistStory
          {...controls}
          coverId="story-friday-projects"
          name="Friday projects"
          color="#7654A3"
          icon="flag"
          description="A few moves worth coming back for."
        />
      ),
    },
    'synced-circuit': {
      name: 'A synced circuit: its pure blue tamed on the spine',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <PlaylistStory {...controls} coverId="story-blue-circuit" name="Blue" color="#0000FF" />,
    },
    'colour-cover': {
      name: 'No climbs yet: the colour and its emoji',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'layout',
      render: (controls) => (
        <PlaylistStory {...controls} coverId="story-fresh-ideas" name="Fresh ideas" color="#6CBAA3" icon="🌱" empty />
      ),
    },
    others: {
      name: "Someone else's playlist: the page header's stamp (Sam · 12), Save and More by",
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <OthersPlaylistStory {...controls} />,
    },
    'own-private': {
      name: 'Your private playlist: Share it? card, Share asks to make it public',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <OwnPlaylistStory {...controls} isPublic={false} />,
    },
    'own-public': {
      name: 'Your public playlist: the stamp shows its 24 saves, Share opens the sheet',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <OwnPlaylistStory {...controls} isPublic />,
    },
    'h1-tension': {
      name: 'The page header on a Tension 12x12: 7A–7C, a square board standing straight',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <OthersPlaylistStory {...controls} board={TENSION_BOARD} coverGrade={TENSION_GRADE} />,
    },
    'h1-tension-landscape': {
      name: 'The page header on a landscape Tension 16x12: the plate shrinks so the grades and the stamp keep their column',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => (
        <OthersPlaylistStory {...controls} board={TENSION_WIDE_BOARD} coverGrade={TENSION_WIDE_GRADE} />
      ),
    },
    'h1-low-grades': {
      name: 'The page header at V0–V2: the lightest gradient',
      layout: 'fullscreen',
      tab: 'discover',
      tabRoot: false,
      readiness: 'explicit',
      render: (controls) => <OthersPlaylistStory {...controls} coverGrade={LOW_GRADE} />,
    },
  },
};
export default stories;
