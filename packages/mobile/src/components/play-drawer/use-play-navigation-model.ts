import { useMemo } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import type { ClimbQueueItem, PlaylistSuggestionSource } from '@boardsesh/queue';
import {
  computeNavigationTargetsWithSuggestions,
  countRemainingQueueItemsWithSuggestions,
  countUpNextBeforeList,
  prepareQueueNavigation,
  projectUpNext,
  findUpcomingQueueItemsWithSuggestions,
  resolveNavigationSuggestionSource,
  resolvePreviewStepSource,
  resolveTrackLabel,
  resolveTrackListClimbUuid,
  resolveTrackPosition,
  resolveUpNextProgress,
  resolveUpNextTrackLabel,
  resolveStepTrack,
  selectNextQueueItemWithSuggestions,
  stepCrossesIntoList,
  upNextHandsBackToList,
  type ReachableClimbPredicate,
  type StepTrack,
} from '@boardsesh/play-view';
import { toBoardName } from '@boardsesh/board-config';
import { resolveClimbRenderBoard, sameRenderBoard } from '../../lib/boards/climb-render-board';
import { canLoadMoreOfTrack, trackForCounting } from '../../lib/playlists/track-pager';
import type { BoardConfig } from './play-drawer-types';
import { resolveListWalkUpNextBadge, resolveTrackEndCard } from './track-end';

/**
 * The frames a swipe peek may draw, or null when the neighbouring climb belongs
 * to a different board than the one currently on screen. Board art is one
 * picture: a peek is drawn over it, so a climb whose holds live on another wall
 * has nothing to show there.
 */
function peekFramesOnBoard(
  peek: Climb | null | undefined,
  activeBoardConfig: BoardConfig,
  renderBoardConfig: BoardConfig,
): string | null {
  if (!peek) {
    return null;
  }
  const resolved = resolveClimbRenderBoard(peek, activeBoardConfig);
  return sameRenderBoard(resolved?.boardConfig ?? activeBoardConfig, renderBoardConfig) ? peek.frames : null;
}

/**
 * How many climbs ahead of the displayed one get their board render warmed
 * while the drawer is open. Three covers a normal run of swipes without piling
 * up work: these renders only ever run when the renderer is idle, but each one
 * still costs a cached PNG on disk and a slot in the overlay index.
 */
const PREFETCH_AHEAD = 3;

/** Content-keyed to keep renderer warming stable across queue broadcasts. */
const PREFETCH_FRAMES_SEPARATOR = '\n';
const NO_PREFETCH_FRAMES: string[] = [];

type PlayNavigationInputs = {
  queue: ClimbQueueItem[];
  displayedQueueItem: ClimbQueueItem | null;
  displayedClimb: Climb | null | undefined;
  drawerPreviewItem: ClimbQueueItem | null;
  drawerPreviewSuggestionSource: PlaylistSuggestionSource | null;
  currentClimbQueueItem: ClimbQueueItem | null;
  /** F3 now-slot mode: the line `nextClimb` / `previousClimb` walk from with nothing current. */
  historyCount?: number | null;
  playlistSuggestionSource: PlaylistSuggestionSource | null;
  activeBoardForNavigation: { boardType: string; layoutId: number } | null | undefined;
  boardConfig: BoardConfig;
  renderBoardConfig: BoardConfig;
  isReachableClimb: ReachableClimbPredicate | undefined;
  enhancementsReady: boolean;
};

/**
 * What the then-signposts read off the walk (see `then-signposts.ts`): where
 * each step lands, whether it leaves Up next for the list, and how much of Up
 * next the climber's own climb plays before its list goes on.
 */
export type PlayNavigationSignposts = {
  /** Queue entries a swipe from Now plays as Up next, even when looking at a preview. */
  upNextCount: number;
  nextTrack: StepTrack;
  previousTrack: StepTrack;
  /** Next leaves Up next for the list. */
  nextCrosses: boolean;
  /** Previous leaves Up next for the list climb it was played from. */
  previousCrosses: boolean;
  /**
   * "Up next first · 4 climbs": the Up next climbs the walk plays before the
   * list goes on, while Next from this climb on the list steps into Up next.
   * Null whenever Next stays on the list (or walks no list).
   */
  upNextFirstCount: number | null;
};

/** Pure render-time derivations: provider reads and pager lifetimes stay in Core. */
export function usePlayNavigationModel({
  queue,
  displayedQueueItem,
  displayedClimb,
  drawerPreviewItem,
  drawerPreviewSuggestionSource,
  currentClimbQueueItem,
  historyCount,
  playlistSuggestionSource,
  activeBoardForNavigation,
  boardConfig,
  renderBoardConfig,
  isReachableClimb,
  enhancementsReady,
}: PlayNavigationInputs) {
  const navigationSuggestionSource = useMemo(
    () =>
      resolveNavigationSuggestionSource({
        previewItem: drawerPreviewItem,
        previewSource: drawerPreviewSuggestionSource,
        committedItem: currentClimbQueueItem,
        committedSource: playlistSuggestionSource,
      }),
    [drawerPreviewItem, drawerPreviewSuggestionSource, currentClimbQueueItem, playlistSuggestionSource],
  );
  // Forward navigation skips queued climbs the wall can't draw (issue #5099), so
  // canNext, the header peek and "N left" agree with where a swipe actually lands.
  //
  // Read off the ACTIVE board, and never off `boardConfig` (or any render-board
  // config derived from the displayed climb). Two reasons, both load-bearing:
  //
  //  1. `boardConfig` is `boardConfigOverride ?? storedActiveBoardConfig`, so
  //     opening a Kilter climb from the board sheet while standing at a Tension
  //     board would scan the Tension queue against Kilter, mark every remaining
  //     climb incompatible and kill `canNext` — a dead swipe under an action bar
  //     still reading "N left".
  //  2. `nextClimb` in the queue provider filters against the active board. Any
  //     other board here makes the peek disagree with the landing.
  //
  // Whatever the drawer is DRAWING, the skip question is always "can the board
  // the climber is standing at light this?".
  const navigationBoardConfig = useMemo(() => {
    if (!activeBoardForNavigation) {
      return undefined;
    }
    const resolvedBoardName = toBoardName(activeBoardForNavigation.boardType);
    return resolvedBoardName
      ? { boardName: resolvedBoardName, layoutId: activeBoardForNavigation.layoutId }
      : undefined;
  }, [activeBoardForNavigation]);
  const preparedQueue = useMemo(() => prepareQueueNavigation(queue), [queue]);
  const navigationTargets = useMemo(
    () =>
      computeNavigationTargetsWithSuggestions(
        queue,
        displayedQueueItem,
        navigationSuggestionSource,
        navigationBoardConfig,
        isReachableClimb,
        preparedQueue,
        historyCount,
      ),
    [
      queue,
      displayedQueueItem,
      navigationSuggestionSource,
      navigationBoardConfig,
      isReachableClimb,
      preparedQueue,
      historyCount,
    ],
  );
  const remainingCount = useMemo(
    () =>
      enhancementsReady
        ? countRemainingQueueItemsWithSuggestions(
            queue,
            displayedQueueItem,
            navigationSuggestionSource,
            navigationBoardConfig,
            isReachableClimb,
            preparedQueue,
            historyCount,
          )
        : 0,
    [
      enhancementsReady,
      queue,
      displayedQueueItem,
      navigationSuggestionSource,
      navigationBoardConfig,
      isReachableClimb,
      preparedQueue,
      historyCount,
    ],
  );
  const navigationState = useMemo(
    () => ({ ...navigationTargets, remainingCount }),
    [navigationTargets, remainingCount],
  );
  // The list a step that only looks carries into its preview (#7227): the
  // track this walk is on, with the step's place in Up next. A look off the
  // climb on the wall then goes on through Up next and down the list, as Next
  // would, rather than stopping at the end of the queue. Null when the walk
  // has no list: a preview opened without one never takes the committed track.
  // A step back onto the list records the Up next climb on screen as the one
  // it stepped off, where Previous retraces from. With no preview on screen the
  // step leaves the climb on the wall itself, so it starts a look, and the
  // list says so (`offWall`): the look's Put on board then leaves the queue as
  // Next would, back up the list too. A preview's steps keep its list as it is.
  const { nextTrackResume, prevTrackResume } = navigationTargets;
  const steppedOffQueueItemUuid = displayedQueueItem?.uuid;
  const offWall = drawerPreviewItem === null;
  const nextPreviewSource = useMemo(
    () => resolvePreviewStepSource(navigationSuggestionSource, nextTrackResume, { steppedOffQueueItemUuid, offWall }),
    [navigationSuggestionSource, nextTrackResume, steppedOffQueueItemUuid, offWall],
  );
  const previousPreviewSource = useMemo(
    () => resolvePreviewStepSource(navigationSuggestionSource, prevTrackResume, { steppedOffQueueItemUuid, offWall }),
    [navigationSuggestionSource, prevTrackResume, steppedOffQueueItemUuid, offWall],
  );

  // The neighbours' headers stay mounted beside the current one, like their
  // boards, so the title and grade being swiped towards are already there.
  const nextHeaderClimb = navigationState.canNext ? (navigationState.nextItem?.climb ?? null) : null;
  const previousHeaderClimb = navigationState.canPrevious ? (navigationState.prevItem?.climb ?? null) : null;

  // "Projects · 4 of 23" (issue #6664): the list the player is walking, read
  // off the RESOLVED track, so the name goes the moment swipes stop following
  // it. It sits in the top bar, which doesn't swipe, so the count changes on
  // landing and the neighbours need no label of their own. While a queued
  // climb plays in the middle of the list it says "Up next · 1 of 3" instead,
  // and the list's own label comes back when the list picks up (#6777).
  const displayedClimbUuid = displayedClimb?.uuid;
  // A track that can't load the rest of its list ends early, so it shows no count.
  const labelSource = useMemo(() => trackForCounting(navigationSuggestionSource), [navigationSuggestionSource]);
  const trackPosition = useMemo(
    () => resolveTrackPosition(queue, displayedQueueItem, navigationSuggestionSource, preparedQueue),
    [queue, displayedQueueItem, navigationSuggestionSource, preparedQueue],
  );
  const playsUpNext = trackPosition.kind === 'upNext';
  // "· then Projects": the list picks up again once Up next is played, read off
  // the climb the walk's own step lands on after Up next. A list still paging
  // in its next climb carries on too.
  const upNextCarriesOn =
    upNextHandsBackToList(trackPosition, navigationSuggestionSource) ||
    (playsUpNext && canLoadMoreOfTrack(navigationSuggestionSource));
  const currentTrackLabel = useMemo(
    () =>
      playsUpNext
        ? resolveUpNextTrackLabel(
            labelSource,
            // The same board filter as the walk, so the count is the climbs Next plays.
            resolveUpNextProgress(
              queue,
              displayedQueueItem,
              navigationSuggestionSource,
              preparedQueue,
              navigationBoardConfig,
              isReachableClimb,
            ),
            upNextCarriesOn,
          )
        : resolveTrackLabel(labelSource, displayedClimbUuid),
    [
      playsUpNext,
      labelSource,
      queue,
      displayedQueueItem,
      navigationSuggestionSource,
      preparedQueue,
      navigationBoardConfig,
      isReachableClimb,
      displayedClimbUuid,
      upNextCarriesOn,
    ],
  );
  // How far down the list the walk is, for paging: while Up next plays, the
  // list climb it picks up after, not the queued climb on screen.
  const trackListClimbUuid = resolveTrackListClimbUuid(trackPosition, navigationSuggestionSource);

  // Where the queue's Now sits: one Map read off the prepared queue, never a scan.
  const currentClimbQueueItemUuid = currentClimbQueueItem?.uuid;
  const committedQueueIndex = useMemo(
    () => (currentClimbQueueItemUuid ? (preparedQueue.firstIndexByUuid.get(currentClimbQueueItemUuid) ?? -1) : -1),
    [preparedQueue, currentClimbQueueItemUuid],
  );
  // The badge, preview note and analytics describe the committed queue. A
  // temporary look at a different list must not change what the sheet counts.
  const upNextCount = useMemo(
    () =>
      projectUpNext(queue, currentClimbQueueItem, playlistSuggestionSource, {
        activeConfig: navigationBoardConfig,
        isReachable: isReachableClimb,
        historyCount,
      }).count,
    [queue, currentClimbQueueItem, playlistSuggestionSource, navigationBoardConfig, isReachableClimb, historyCount],
  );
  const listWalkUpNextCount = resolveListWalkUpNextBadge(currentTrackLabel, upNextCount);

  // The then-signposts' reading of the walk: each step's own `trackResume`
  // says where it lands, so the signs follow the swipe, never a second guess.
  const nextTrack = resolveStepTrack(trackPosition, nextTrackResume);
  const previousTrack = resolveStepTrack(trackPosition, prevTrackResume);
  const nextCrosses = stepCrossesIntoList(trackPosition, nextTrackResume);
  const previousCrosses = stepCrossesIntoList(trackPosition, prevTrackResume);
  // Only worked out while Next plays Up next; from a climb already in it the
  // count is null (`countUpNextBeforeList` counts from the list).
  const entersUpNext = nextTrack === 'upNext';
  const upNextFirstCount = useMemo(
    () =>
      entersUpNext
        ? countUpNextBeforeList(
            queue,
            displayedQueueItem,
            navigationSuggestionSource,
            preparedQueue,
            navigationBoardConfig,
            isReachableClimb,
          )
        : null,
    [
      entersUpNext,
      queue,
      displayedQueueItem,
      navigationSuggestionSource,
      preparedQueue,
      navigationBoardConfig,
      isReachableClimb,
    ],
  );
  const signposts = useMemo<PlayNavigationSignposts>(
    () => ({ upNextCount, nextTrack, previousTrack, nextCrosses, previousCrosses, upNextFirstCount }),
    [upNextCount, nextTrack, previousTrack, nextCrosses, previousCrosses, upNextFirstCount],
  );

  // Past the list's last climb: the end card, and where "Keep going with your
  // queue" goes. Only worked out at the end of a list; everywhere else it is null
  // and costs nothing. Withheld while more of the list is on its way.
  const atTrackEnd = navigationState.atTrackEnd;
  // A preview goes back to Now only when there is one to go back to.
  const previewOverNow = drawerPreviewItem != null && currentClimbQueueItem != null;
  const trackEndCard = useMemo(() => {
    if (!atTrackEnd) {
      return null;
    }
    // From Now, or from the top of the queue without one. A Now that is not
    // in the queue walks nothing, and the card falls back to the first climb.
    const queueSuccessor = selectNextQueueItemWithSuggestions(
      queue,
      currentClimbQueueItem,
      null,
      navigationBoardConfig,
      isReachableClimb,
      preparedQueue,
      historyCount,
    ).item;
    return resolveTrackEndCard({
      navigationState: { atTrackEnd },
      moreToLoad: canLoadMoreOfTrack(navigationSuggestionSource),
      trackLabel: currentTrackLabel,
      queue,
      committedQueueIndex,
      historyCount,
      queueSuccessor,
      previewOverNow,
      committedClimbName: currentClimbQueueItem?.climb?.name ?? null,
    });
  }, [
    atTrackEnd,
    committedQueueIndex,
    historyCount,
    currentClimbQueueItem,
    preparedQueue,
    queue,
    navigationBoardConfig,
    isReachableClimb,
    navigationSuggestionSource,
    currentTrackLabel,
    previewOverNow,
  ]);
  const nextHeaderBoard = useMemo(
    () => resolveClimbRenderBoard(nextHeaderClimb, boardConfig)?.boardConfig ?? renderBoardConfig,
    [nextHeaderClimb, boardConfig, renderBoardConfig],
  );
  const previousHeaderBoard = useMemo(
    () => resolveClimbRenderBoard(previousHeaderClimb, boardConfig)?.boardConfig ?? renderBoardConfig,
    [previousHeaderClimb, boardConfig, renderBoardConfig],
  );
  // The swipe peeks paint the neighbouring climbs' holds under the CURRENT
  // board art. A neighbour from another board has no holds there, so it would
  // peek as an empty wall (or, worse, light unrelated holds that happen to share
  // ids). Withhold its frames and let the board swap on commit instead (#5099).
  const nextPeekFrames = useMemo(
    () => peekFramesOnBoard(navigationState.nextItem?.climb, boardConfig, renderBoardConfig),
    [navigationState.nextItem, boardConfig, renderBoardConfig],
  );
  const prevPeekFrames = useMemo(
    () => peekFramesOnBoard(navigationState.prevItem?.climb, boardConfig, renderBoardConfig),
    [navigationState.prevItem, boardConfig, renderBoardConfig],
  );

  // The climbs a few swipes ahead, warmed while the renderer is idle so getting
  // to them is a cache hit (#5187). Same board filter as the peeks: a climb on
  // another wall has nothing to draw here, and would warm a render the carousel
  // never asks for. The displayed climb is dropped (it is already on screen) and
  // duplicate frames collapse, since one render serves every climb that lights
  // the same holds.
  const displayedClimbFrames = displayedClimb?.frames;
  const upcomingPrefetchFramesKey = useMemo(() => {
    if (!enhancementsReady) {
      return '';
    }
    const upcomingItems = findUpcomingQueueItemsWithSuggestions(
      queue,
      displayedQueueItem,
      navigationSuggestionSource,
      PREFETCH_AHEAD,
      navigationBoardConfig,
      isReachableClimb,
      preparedQueue,
      historyCount,
    );
    const framesToWarm = new Set<string>();
    for (const item of upcomingItems) {
      const frames = peekFramesOnBoard(item.climb, boardConfig, renderBoardConfig);
      if (!frames || frames === displayedClimbFrames || framesToWarm.has(frames)) {
        continue;
      }
      // A multi-frame route plays back frame by frame once it is current
      // (`playback.currentFrameString`), and its first accumulated frame is a
      // different cache key from the flattened union the catalog string would
      // warm. Nothing worth warming there; boulders are the 99.9% case anyway.
      if (frames.includes(',')) {
        continue;
      }
      framesToWarm.add(frames);
    }
    return [...framesToWarm].join(PREFETCH_FRAMES_SEPARATOR);
  }, [
    enhancementsReady,
    preparedQueue,
    isReachableClimb,
    queue,
    displayedQueueItem,
    historyCount,
    navigationSuggestionSource,
    navigationBoardConfig,
    boardConfig,
    renderBoardConfig,
    displayedClimbFrames,
  ]);
  // Split back out of the joined key rather than memoized on the walk's inputs:
  // the queue gets a fresh array identity on every broadcast, and a new array
  // here would remount every warmed render for a list that hasn't changed.
  const upcomingPrefetchFrames = useMemo(
    () => (upcomingPrefetchFramesKey ? upcomingPrefetchFramesKey.split(PREFETCH_FRAMES_SEPARATOR) : NO_PREFETCH_FRAMES),
    [upcomingPrefetchFramesKey],
  );

  return {
    navigationSuggestionSource,
    navigationState,
    nextPreviewSource,
    previousPreviewSource,
    currentTrackLabel,
    trackListClimbUuid,
    trackEndCard,
    listWalkUpNextCount,
    signposts,
    nextHeaderClimb,
    previousHeaderClimb,
    nextHeaderBoard,
    previousHeaderBoard,
    nextPeekFrames,
    prevPeekFrames,
    upcomingPrefetchFrames,
  };
}
