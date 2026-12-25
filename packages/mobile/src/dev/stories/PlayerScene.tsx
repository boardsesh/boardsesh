import { useHorizontalSafeArea } from '../../hooks/use-horizontal-safe-area';
import { playContentSideInsets } from '../../components/play-drawer/play-content-side-insets';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { resolveDisplayGrade } from '../../lib/boardsesh-grade-display';
import { StorySprayBoard } from './StorySprayBoard';
import type { StoryBoardFixture } from '../fixtures/boards';
import { boardSupportsMirroring } from '@boardsesh/board-config';
import { useTranslation } from 'react-i18next';
import { PlayerTopCaption } from '../../components/play-drawer/PlayerTopCaption';
import { resolveTopListContextFrame } from '../../components/play-drawer/top-list-context-frame';
import { formatBrowseCaption, type TrackLabelParts } from '../../components/play-drawer/track-label-text';
import { useCallback, useMemo, useState } from 'react';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { useWallSwap } from '../../components/play-drawer/use-wall-swap';
import { PLAYER_SWAP_LOOK } from '../../components/play-drawer/player-swap-look';
import { swapLookTransition } from '../../components/play-drawer/swap-look-driver';
import { WALL_SWAP_NATIVE_API } from '../../components/play-drawer/wall-swap';
import { climbOverlayGpuApiVersion } from '../../lib/board-render/gpu-native-capability';
import { SwipeBoardCarousel } from '../../components/play-drawer/SwipeBoardCarousel';
import { useSwipeNavigation, useSwipePager, useSwipePages } from '../../components/play-drawer/use-swipe-pager';
import type { WallControlSwap } from '../../components/play-drawer/WallControlButton';
import type { BoardSwapFrame } from '../../components/play-drawer/swap-look';
import { PLAYER_SWAP_LOOK_ENCODED } from '../../components/play-drawer/player-swap-look';
import { getBoardRenderData } from '../../lib/board-details';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChromeIconButton } from '../../components/ChromeIconButton';
import { PlayTopChromeView } from '../../components/play-drawer/PlayTopChromeView';
import { PlayStageView } from '../../components/play-drawer/PlayStageView';
import { PlayDrawerHeader } from '../../components/play-drawer/PlayDrawerHeaderView';
import { PlayDrawerActionBar } from '../../components/play-drawer/PlayDrawerActionBar';
import { WallStatePillView } from '../../components/play-drawer/WallStatePillView';
import { EMPTY_WALL_CONTROL, resolveWallControl } from '../../components/play-drawer/wall-control';
import { wallControlUsesFrost } from '../../components/play-drawer/wall-control-frost';
import { useStoryWallGlow } from './use-story-wall-glow';
import { useStoryClimbLater, type StoryClimbLater } from './use-story-climb-later';
import { DEFAULT_PLAYER_BUTTONS } from '../../lib/player-buttons';
import type { PlayerButtonsLayout } from '../../lib/player-buttons';
import { resolveBusyWallQuestion } from '../../components/play-drawer/busy-wall-question';
import { useTheme } from '../../providers/theme-provider';
import { STORY_BOARD, STORY_CLIMBS } from '../fixtures/climbs';
import { spacing } from '../../theme/tokens';
import { StoryBoard } from './StoryBoard';
import { formatBoardKindLabel } from '../../lib/boards/climb-render-board';
import type { StoryRenderControls } from './types';

const noop = () => {};
/**
 * Where the board cannot swap (the iOS Simulator reports native API 1, so it
 * pages PNGs), the story runs the player's swap look on the pager itself and
 * hands its frames to the frost, so the frost's side can still be checked there.
 */
const BOARD_SWAPS = climbOverlayGpuApiVersion >= WALL_SWAP_NATIVE_API;
const STORY_SWAP_LOOK = swapLookTransition(PLAYER_SWAP_LOOK);
/**
 * `driving`: this phone drives the wall (a live drive), so the wall button wears the frost.
 * `otherBoard` (#8510): the climber is at a Kilter, linked to it, and the climb
 * on screen is drawn on the fixture's board. The wall button says Switch to
 * {board}; a tap switches, and the label cross-fades to what that board offers.
 * `previewUnlinked`: a climb held back from the board, with no link to one.
 * `noBoard`: no board picked, so the wall button has nothing to say.
 */
export type PlayerSceneState =
  | 'lit'
  | 'driving'
  | 'preview'
  | 'previewUnlinked'
  | 'crew'
  | 'dark'
  | 'disconnected'
  | 'busy'
  | 'otherBoard'
  | 'noBoard';
/** The board the climber is at in the `otherBoard` state. */
const OTHER_BOARD_ACTIVE_NAME = 'Kilter';
/** A workout stage on the top bar's first line, so the caption takes its short form. */
const STORY_WORKOUT_STAGE: TrackLabelParts = {
  name: 'Power endurance',
  count: 'Rep 2 of 4',
  accessibilityLabel: 'Power endurance, Rep 2 of 4',
};
/** The production player's layout, header, board and actions driven entirely by local story state. */
export function PlayerScene({
  state = 'lit',
  fixture = { board: STORY_BOARD, climbs: STORY_CLIMBS },
  boardControl = 'wallButton',
  onReady,
  onError,
  swipeBoard = false,
  workout = false,
  climbLater: climbLaterStory,
  isLinked = true,
  miniPlayerMirrors = false,
  buttons = DEFAULT_PLAYER_BUTTONS,
}: StoryRenderControls & {
  state?: PlayerSceneState;
  /** A workout runs: its stage names the top bar's first line. */
  workout?: boolean;
  boardControl?: 'wallButton' | 'lightbulb';
  fixture?: StoryBoardFixture;
  /**
   * The player's own swipeable board (the stationary GPU carousel and its wall
   * swap) instead of a still board, with the wall button's frost following its
   * frames as `PlayCore` wires it. Swipe the board to see the frost follow.
   */
  swipeBoard?: boolean;
  /** Climb later in the player (#6002). Left out, the scene has none. */
  climbLater?: StoryClimbLater;
  /** `otherBoard` only: off, the climber has let go of the board they are at. */
  isLinked?: boolean;
  /** The bar as it is beside a MiniPlayer that has its first row. */
  miniPlayerMirrors?: boolean;
  /** The climber's buttons, as set in View options. */
  buttons?: PlayerButtonsLayout;
}) {
  const { systemColors } = useTheme();
  const { t } = useTranslation('session');
  const insets = useSafeAreaInsets();
  const sideInsets = playContentSideInsets('route', useHorizontalSafeArea());
  const [index, setIndex] = useState(0);
  const [mirrored, setMirrored] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [lit, setLit] = useState(state === 'lit' || state === 'driving');
  const { board, climbs } = fixture;
  const climb = climbs[index];
  const { gradeFormat } = useGradeFormat();
  const grade = resolveDisplayGrade(climb, { useBoardseshGrades: false, gradeFormat, boardName: board.boardName });
  const previous = useCallback(() => setIndex((position) => Math.max(0, position - 1)), []);
  const next = useCallback(() => setIndex((position) => Math.min(climbs.length - 1, position + 1)), [climbs.length]);
  const toggleMirror = useCallback(() => setMirrored((current) => !current), []);
  const toggleFavorite = useCallback(() => setFavorite((current) => !current), []);
  const preview = state === 'preview' || state === 'previewUnlinked' || state === 'crew' || state === 'busy';
  // Until the climber switches: then the fixture's board is theirs, and the
  // scene reads as that board's own state.
  const [switched, setSwitched] = useState(false);
  const onOtherBoard = state === 'otherBoard' && !switched;
  const { t: tBoards } = useTranslation('boards');
  // The player's own naming, so a spray fixture reads "Spraywall" as in the app.
  const otherBoardName = formatBoardKindLabel(board.boardName, tBoards('mobile.boardDetail.spray.kind'));
  const resolvePressAction = () => {
    if (fixture.spray) {
      if (lit) {
        return 'releaseWall' as const;
      }
      return 'takeWall' as const;
    }
    if (state === 'disconnected' || state === 'previewUnlinked') {
      return 'connect' as const;
    }
    if (state === 'crew') {
      return 'relay' as const;
    }
    return 'disconnect' as const;
  };
  const localConnected =
    !fixture.spray && isLinked && !['disconnected', 'previewUnlinked', 'crew', 'noBoard'].includes(state);
  const resolvedWallControl = resolveWallControl({
    switchBoard: onOtherBoard
      ? {
          via: 'owned',
          name: otherBoardName,
          brand: otherBoardName,
          activeName: OTHER_BOARD_ACTIVE_NAME,
          activeBrand: OTHER_BOARD_ACTIVE_NAME,
        }
      : null,
    commitButton: preview ? 'putOnWall' : null,
    pressAction: resolvePressAction(),
    holderIsAuthoritative: state === 'crew',
    localConnected,
    pending: false,
    displayedLit: lit,
    offWall: false,
    wallHeldLocally: !!fixture.spray && lit,
    holderIsSelfAccount: false,
    selfFace: { name: 'You', avatarUrl: null },
    crewFace: { name: 'Sam', avatarUrl: null },
    confirmArmed: false,
    commitLabel: 'putOnWall',
    otherClimbLit: preview,
    writing: false,
    navigationCommits: !preview,
    driveMode: state === 'driving' ? 'live' : undefined,
  });
  const wallControl = state === 'noBoard' ? EMPTY_WALL_CONTROL : resolvedWallControl;
  const { climbLater, climbLaterNews, climbKey } = useStoryClimbLater(climbLaterStory, {
    climb,
    boardConfig: board,
    isMirrored: mirrored,
    isBoardConnected: localConnected,
    wallState: wallControl.state,
    hasBoard: state !== 'noBoard',
    boardHasLights: !fixture.spray,
  });
  // The top bar: the workout stage, and the caption naming another board's climb.
  const caption = onOtherBoard
    ? formatBrowseCaption({ kind: 'otherBoard', boardName: otherBoardName, activeName: OTHER_BOARD_ACTIVE_NAME }, t, {
        sharesLine: workout,
      })
    : null;
  const topParts = workout ? STORY_WORKOUT_STAGE : null;
  const topFrame = resolveTopListContextFrame({
    isPane: false,
    chromeButtonSize: 44,
    trailingContentWidth: 44,
    hasMenu: true,
    gap: spacing[2],
  });
  // Driving draws the frost from the climb's lit holds, as the real player
  // does; a spray wall has no lights, so it never frosts.
  const wallGlow = useStoryWallGlow({
    board,
    climb,
    mirrored,
    shown: !fixture.spray && wallControlUsesFrost(wallControl),
  });
  // The swipeable board, and the frost following it (as PlayCore wires both).
  const { pager, stepSignal } = useSwipePager();
  useSwipeNavigation(pager, next, previous);
  const previousClimb = index > 0 ? climbs[index - 1] : null;
  const nextClimb = index < climbs.length - 1 ? climbs[index + 1] : null;
  const centerPage = useSwipePages(pager, stepSignal, previousClimb?.uuid ?? null, climb.uuid, nextClimb?.uuid ?? null);
  const swapFrames = useSharedValue<BoardSwapFrame | null>(null);
  const storyFrames = useWallSwap(pager, centerPage, swipeBoard && !BOARD_SWAPS, STORY_SWAP_LOOK);
  const drivesFrames = swipeBoard && !BOARD_SWAPS;
  useAnimatedReaction(
    () => (drivesFrames ? storyFrames.value : undefined),
    (frame) => {
      if (frame !== undefined) {
        swapFrames.value = frame;
      }
    },
  );
  const followsBoard = swipeBoard && wallGlow !== null;
  const previousGlow = useStoryWallGlow({
    board,
    climb: previousClimb ?? climb,
    mirrored,
    shown: followsBoard && previousClimb !== null,
  });
  const nextGlow = useStoryWallGlow({
    board,
    climb: nextClimb ?? climb,
    mirrored,
    shown: followsBoard && nextClimb !== null,
  });
  const wallSwap = useMemo<WallControlSwap | undefined>(
    () =>
      followsBoard
        ? { frames: swapFrames, centerPage, previous: previousGlow, next: nextGlow, look: PLAYER_SWAP_LOOK_ENCODED }
        : undefined,
    [followsBoard, swapFrames, centerPage, previousGlow, nextGlow],
  );
  const boardRenderData = useMemo(
    () => getBoardRenderData({ ...board, setIds: board.setIds.split(',').map(Number) }),
    [board],
  );
  const resolveBoard = () => {
    if (swipeBoard && boardRenderData && !fixture.spray) {
      return (
        <SwipeBoardCarousel
          boardName={board.boardName}
          boardRenderData={boardRenderData}
          layoutId={board.layoutId}
          sizeId={board.sizeId}
          setIds={board.setIds}
          currentFrames={climb.frames}
          nextFrames={nextClimb?.frames ?? null}
          prevFrames={previousClimb?.frames ?? null}
          pager={pager}
          centerPage={centerPage}
          mirrored={mirrored}
          canSwipeNext={nextClimb !== null}
          canSwipePrevious={previousClimb !== null}
          onSwipeNext={next}
          onSwipePrevious={previous}
          swapFrameMirror={BOARD_SWAPS ? swapFrames : undefined}
        />
      );
    }
    if (fixture.spray) {
      return (
        <StorySprayBoard
          geometry={fixture.spray}
          frames={climb.frames}
          mirrored={mirrored}
          onReady={onReady}
          onError={onError}
        />
      );
    }
    return (
      <StoryBoard
        key={climb.uuid + String(mirrored)}
        climb={climb}
        board={board}
        mirrored={mirrored}
        onReady={onReady}
        onError={onError}
      />
    );
  };
  const resolveCommitButton = () => {
    if (state === 'busy') {
      return 'confirm' as const;
    }
    if (preview) {
      return 'putOnWall' as const;
    }
    return null;
  };
  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: systemColors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: sideInsets.left,
          paddingRight: sideInsets.right,
        },
      ]}
    >
      <PlayStageView
        topChrome={
          <PlayTopChromeView
            onDismiss={noop}
            closeLabel="Close"
            chromeButtonSize={44}
            trailing={<ChromeIconButton icon="more" onPress={noop} accessibilityLabel="More actions" />}
            caption={
              <PlayerTopCaption
                parts={topParts}
                caption={{ topBarCaption: caption, outranksClimbLater: false, previewNoteOnLine: null }}
                frame={topFrame}
                height={44}
                climbLaterNews={climbLaterNews}
                climbKey={climbKey}
              />
            }
          />
        }
        header={
          <PlayDrawerHeader
            name={climb.name}
            difficulty={grade.label}
            rawDifficulty={climb.difficulty}
            gradeColor={grade.color}
            qualityAverage={climb.quality_average}
            ascensionistCount={climb.ascensionist_count ?? 0}
            setterUsername={climb.setter_username ?? ''}
            boardName={board.boardName}
            angle={board.angle}
            leading={
              preview ? (
                <WallStatePillView
                  state="browsing"
                  backTarget="current"
                  onPress={() => setLit(true)}
                  driver={null}
                  driverName={null}
                />
              ) : undefined
            }
          />
        }
        board={resolveBoard()}
        controls={
          <PlayDrawerActionBar
            canSwipePrevious={index > 0}
            canSwipeNext={index < climbs.length - 1}
            isMirrored={mirrored}
            supportsMirroring={boardSupportsMirroring(board.boardName, board.layoutId)}
            isFavorited={favorite}
            climbLater={climbLater}
            miniPlayerMirrors={miniPlayerMirrors}
            buttons={buttons}
            remainingQueueCount={climbs.length - index - 1}
            wallControl={wallControl}
            wallGlow={wallGlow}
            wallSwap={wallSwap}
            boardControl={boardControl}
            onWallControlPress={() => (onOtherBoard ? setSwitched(true) : setLit((current) => !current))}
            tickBoardValue={onOtherBoard ? t('playView.wallState.otherBoardClimb', { board: otherBoardName }) : null}
            currentAngle={board.angle}
            ascentCount={0}
            onPrevClick={previous}
            onNextClick={next}
            onMirror={toggleMirror}
            onToggleFavorite={toggleFavorite}
            onOpenQueue={noop}
            onTickPress={noop}
            onTickLongPress={noop}
            commitButton={resolveCommitButton()}
            busyWall={
              state === 'busy'
                ? resolveBusyWallQuestion({
                    holder: { name: 'Sam', avatarUrl: null },
                    wallClimbName: 'Crimp Ladder',
                    selfHoldsBoard: true,
                    ready: true,
                  })
                : null
            }
            onKeepTheirs={noop}
            onCommit={() => setLit(true)}
          />
        }
      />
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  grabber: { height: spacing[4] },
});
