import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { StoryClimbArtObserverProvider, renderStoryClimbContent } from '../../dev/stories/StoryClimbRow';
import { StoryPage, StoryPageLabel, useStoryArtReadiness } from '../../dev/stories/StoryPage';
import { StoryBoardFixtureContext, type StoryBoardPresentation } from '../../dev/stories/story-board-fixture';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useSmartPlaylistStoryTiles } from '../../dev/stories/use-smart-playlist-story-tiles';
import { useTheme } from '../../providers/theme-provider';
import { ALL_BUTTONS_HIDDEN, LIST_GROUPS } from '../climb-actions/climb-list-menu-options';
import { buildClimbMenuItems } from '../climb-actions/climb-menu-items';
import { ClimbListRowView, type ClimbListRowViewProps } from '../ClimbListRow';
import { DiscoverQuickGrid } from '../playlist/DiscoverQuickGrid';
import { buildPlayDrawerMenuRows } from '../play-drawer/play-drawer-menu-rows';
import { Toast, type ToastVariant } from '../Toast';

const noop = () => {};
const BOARD: StoryBoardPresentation = { ...STORY_BOARDS['kilter-homewall-7x10'], label: 'Kilter Homewall 7x10' };
const CLIMBS = BOARD.climbs.slice(0, 5);
const ART_KEYS = CLIMBS.map((climb) => climb.uuid);
/** The player with every button in its bar but Climb later, which is off until a climber turns it on. */
const ALL_BUTTONS_IN_BAR = {
  tick: false,
  climbLater: true,
  favorite: false,
  share: false,
  queue: false,
  playNext: false,
  mirror: false,
  angle: false,
};

type MenuPlace = 'list' | 'player';
/** Null is the menu before Climb later, and what signed out or an older server still shows. */
type SavedState = boolean | null;

function useStoryMenu(place: MenuPlace, isSavedForLater: SavedState): ClimbListRowViewProps['menu'] {
  const { t } = useTranslation('climbs');
  const { actionColors } = useTheme();
  return useMemo(() => {
    const items = buildClimbMenuItems(
      {
        climb: CLIMBS[0],
        boardConfig: BOARD.board,
        currentUserId: 'story-user',
        isAuthenticated: true,
        ...(place === 'player' ? { onOpenQueue: noop, onOpenViewOptions: noop } : null),
      },
      {
        t,
        actionColors,
        activeClimbUuid: null,
        wallArchived: false,
        moderationEnabled: true,
        isFavorited: false,
        isSavedForLater,
        canReplay: false,
      },
      noop,
    );
    return {
      rows: buildPlayDrawerMenuRows(
        items,
        place === 'player'
          ? { hidden: ALL_BUTTONS_IN_BAR, isActiveClimb: false }
          : { hidden: ALL_BUTTONS_HIDDEN, isActiveClimb: false, groups: LIST_GROUPS },
      ),
      onSelectIndex: noop,
      menuKey: `climb-later-${place}`,
      accessibilityActions: [],
      onAccessibilityAction: noop,
    };
  }, [t, actionColors, place, isSavedForLater]);
}

type MenuStoryProps = StoryRenderControls & {
  /** Opens this menu on the first climb once the art is drawn. Left out, the menu stays closed. */
  menu?: { place: MenuPlace; isSavedForLater: SavedState };
  toast?: { message: string; variant: ToastVariant; actionLabel?: string };
};

function ClimbRowsStory({ onReady, onError, menu, toast }: MenuStoryProps) {
  const [artReady, setArtReady] = useState(false);
  const rowMenu = useStoryMenu(menu?.place ?? 'list', menu?.isSavedForLater ?? null);
  const markArtReady = useCallback(() => setArtReady(true), []);
  const onDisplayed = useStoryArtReadiness(ART_KEYS, markArtReady);
  const waitsForMenu = menu != null;
  useEffect(() => {
    if (!artReady || waitsForMenu) {
      return;
    }
    const frame = requestAnimationFrame(onReady);
    return () => cancelAnimationFrame(frame);
  }, [artReady, waitsForMenu, onReady]);
  return (
    <StoryBoardFixtureContext.Provider value={BOARD}>
      <StoryClimbArtObserverProvider onDisplayed={onDisplayed} onError={onError}>
        <StoryPage ground="plain">
          <View>
            {CLIMBS.map((climb, index) => (
              <ClimbListRowView
                key={climb.uuid}
                {...BOARD.board}
                climb={climb}
                onPress={noop}
                quickActionsEnabled
                thumbnailEnabled
                showMoreButton
                openMenuRequest={menu && artReady && index === 0 ? 'story-open' : undefined}
                onMenuPresented={onReady}
                renderContent={renderStoryClimbContent}
                menu={rowMenu}
              />
            ))}
          </View>
        </StoryPage>
        {toast && artReady ? (
          <Toast
            toast={{
              id: 'story',
              message: toast.message,
              variant: toast.variant,
              duration: STORY_TOAST_MS,
              action: toast.actionLabel ? { label: toast.actionLabel, onPress: noop } : undefined,
            }}
            onDismiss={noop}
          />
        ) : null}
      </StoryClimbArtObserverProvider>
    </StoryBoardFixtureContext.Provider>
  );
}

/** Long enough to photograph; the app's own toast with a button stays five seconds. */
const STORY_TOAST_MS = 600_000;

type ToastScene = 'saved' | 'removed' | 'failed' | 'full';

function ToastStory({ scene, ...controls }: StoryRenderControls & { scene: ToastScene }) {
  const { t } = useTranslation('common');
  const toasts: Record<ToastScene, NonNullable<MenuStoryProps['toast']>> = {
    saved: { message: t('climbLater.savedTo'), variant: 'success', actionLabel: t('climbLater.seeList') },
    removed: { message: t('climbLater.removedFrom'), variant: 'success', actionLabel: t('climbLater.undo') },
    failed: { message: t('climbLater.errors.failed'), variant: 'error' },
    full: { message: t('climbLater.errors.full'), variant: 'error' },
  };
  return <ClimbRowsStory {...controls} toast={toasts[scene]} />;
}

const NEW_ACCOUNT_BEFORE: readonly SmartPlaylistType[] = ['LIKED_CLIMBS', 'FIVE_STARS', 'CREATED_CLIMBS', 'PROJECTS'];
const NEW_ACCOUNT_AFTER: readonly SmartPlaylistType[] = ['CLIMB_LATER', ...NEW_ACCOUNT_BEFORE.slice(0, 3)];

function DiscoverTilesStory() {
  return (
    <StoryPage ground="plain">
      <StoryPageLabel>Before</StoryPageLabel>
      <DiscoverQuickGrid tiles={useSmartPlaylistStoryTiles(NEW_ACCOUNT_BEFORE)} />
      <StoryPageLabel>After</StoryPageLabel>
      <DiscoverQuickGrid tiles={useSmartPlaylistStoryTiles(NEW_ACCOUNT_AFTER)} />
    </StoryPage>
  );
}

const page = { layout: 'fullscreen', tab: 'climbs', readiness: 'explicit' } as const;

const stories: StoryModule = {
  title: 'Climb later / In the menus',
  stories: {
    'hold-before': {
      ...page,
      name: 'Before: a climb held in a list',
      render: (controls) => <ClimbRowsStory {...controls} menu={{ place: 'list', isSavedForLater: null }} />,
    },
    'hold-save': {
      ...page,
      name: 'After: a climb held in a list',
      render: (controls) => <ClimbRowsStory {...controls} menu={{ place: 'list', isSavedForLater: false }} />,
    },
    'hold-remove': {
      ...page,
      name: 'After: a climb held that is already saved',
      render: (controls) => <ClimbRowsStory {...controls} menu={{ place: 'list', isSavedForLater: true }} />,
    },
    // The player's rows in its own order. They hang from a list row here, because
    // only a row's menu can be opened without a tap.
    'player-before': {
      ...page,
      name: "Before: the rows of the player's ⋯",
      render: (controls) => <ClimbRowsStory {...controls} menu={{ place: 'player', isSavedForLater: null }} />,
    },
    'player-save': {
      ...page,
      name: "After: the rows of the player's ⋯",
      render: (controls) => <ClimbRowsStory {...controls} menu={{ place: 'player', isSavedForLater: false }} />,
    },
    'toast-saved': {
      ...page,
      name: 'Saved from a menu',
      render: (controls) => <ToastStory {...controls} scene="saved" />,
    },
    'toast-removed': {
      ...page,
      name: 'Taken off from a menu',
      render: (controls) => <ToastStory {...controls} scene="removed" />,
    },
    'toast-failed': {
      ...page,
      name: 'The save was lost',
      render: (controls) => <ToastStory {...controls} scene="failed" />,
    },
    'toast-full': {
      ...page,
      name: 'The list is full',
      render: (controls) => <ToastStory {...controls} scene="full" />,
    },
    'discover-tile': {
      name: 'Discover for a new account, before and after',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <DiscoverTilesStory />,
    },
  },
};
export default stories;
