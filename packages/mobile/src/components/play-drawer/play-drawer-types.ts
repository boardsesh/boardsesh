import type { AnalyticsEventProperties } from '@boardsesh/analytics';
import type { ReactNode } from 'react';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { ClimbQueueItem, PlaylistSuggestionSource, SetCurrentClimbOptions } from '@boardsesh/queue';
import type { ReadyBoardArtSnapshot } from '../../lib/board-render/ready-board-art';
import type { SwitchBoardLabels, SwitchBoardTarget } from '../../lib/boards/switch-board-target';
import type { SwitchBoardOutcome } from '../../lib/boards/use-switch-board';
import type { DismissSurfaceAndWait } from '../create-climb/use-create-climb-navigation';
import type { SwipeDismissAnimation } from './use-drawer-dismiss-gesture';
import type { LogbookCardActions } from './logbook/use-logbook-note-sheet';

// Matches DrawerHostProvider's string-backed route/preview configuration and
// override callback contracts. Keep that existing boundary here; narrowing the
// whole drawer contract would span its hosts and cross-board preview resolution.
export type BoardConfig = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

export type PlayDrawerOpenOptions = {
  /** A shared climb is a private look even when this phone drives the wall. */
  sharedClimb?: boolean;
  sharedBoard?: UserBoard;
  /** Bound by the host. Only changes the board used to render this preview. */
  showOnMyBoard?: () => void;
  endSharedPreview?: () => void;
  /** Already displayed art for this exact target; never changes queue semantics. */
  readyBoardArt?: ReadyBoardArtSnapshot;
  /**
   * The caller already dispatched `setCurrentClimb` for this climb (the
   * drawer-host queue / suggestion / board-sheet taps and playlist activation
   * do this). The drawer renders from `currentClimbQueueItem` and skips its own
   * commit so the item isn't dispatched twice. No browse latch — the shown climb
   * IS the active climb, so the header pill and the commit row stay stood down.
   */
  committedExternally?: boolean;
  /**
   * View-only preview: show this item in the drawer WITHOUT committing it to the
   * queue. The header chip becomes the way back (a back glyph, with the face of
   * whoever lit the wall when back lands on it) and Put on the wall sits in the
   * action bar's second row. Used by the explicit "Preview" climb
   * action, the deep-link / standalone climb-page route, the workout builder, and
   * the peer-driven wall climb behind the accessory bar. The lightbulb keeps
   * acting on the active climb, not this preview.
   */
  previewQueueItem?: ClimbQueueItem | null;
  /** Queue selection/replay intent, applied only when this preview is put on the wall. */
  previewCommitOptions?: SetCurrentClimbOptions;
  /**
   * The preview is the live wall climb behind the accessory bar — a peer (or
   * another climber on this board) is driving the wall and this climb is lit
   * right now. The pill then reads "On the wall" (the displayed climb IS the lit
   * one) and there's nothing to commit, so only "Back to live" remains. Only
   * meaningful alongside `previewQueueItem`.
   */
  previewIsWallClimb?: boolean;
  /**
   * Playlist source that seeds the drawer's next/previous suggestions for a
   * preview open (the suggestion source isn't on the queue yet). Drives
   * swipe-through-playlist in the drawer without re-dispatching.
   */
  playlistSuggestionSource?: PlaylistSuggestionSource | null;
  /**
   * The accessory bar or the mini player reopening the current climb, or a
   * preview-first pick of the climb already up (a queue sheet row, Replay from
   * here, the playlist switch). Every other open of the current climb is a
   * pick, which lights a climb the #4979 hold kept dark
   * (docs/product/current-climb-outside-queue.md, section 6); this one only shows the
   * climb, so a hold stays and the player offers Put on the wall.
   */
  reopensCurrent?: boolean;
  /**
   * The MiniPlayer reopening the climber's last pick (`lib/last-pick-store.ts`):
   * the mirror flip the player showed on that preview, put back. Only
   * meaningful alongside `previewQueueItem`.
   */
  previewMirrored?: boolean;
  /**
   * The MiniPlayer reopening the last pick: the wall as it was when the
   * climber started looking, and when, so the busy-wall question compares
   * against THAT wall rather than the wall at the reopen. A crewmate who lit
   * something while the player was closed still gets asked about. Only
   * meaningful alongside `previewQueueItem`.
   */
  previewLatchStart?: { wallClimbUuid: string | null; at: number };
  /**
   * The MiniPlayer's bulb on a last pick that isn't lit (owner decision A):
   * once the preview lands, press Put on board for it, through the wall
   * button's own handler, so the busy-wall question in a crew and the timed
   * drive per Stop driving after both apply. A pane's later replay never
   * presses. Only meaningful alongside `previewQueueItem`.
   */
  putOnBoard?: boolean;
  /**
   * They came from a video, and closing this drawer goes back to it (`lib/climb-videos/way-back.ts`). Any other
   * open comes without it, and then there is no way back.
   */
  videoToReturnTo?: string;
};

/**
 * The climb the route wants the player to show. `nonce` is bumped by the host on
 * every open request so this re-applies even when navigation is a no-op (the user
 * re-tapping a climb while the player route is already mounted).
 */
export type PlayDrawerOpenTarget = {
  climb: Climb;
  options?: PlayDrawerOpenOptions;
  nonce: number;
  /**
   * Set on a target the host keeps after it lands (the iPad pane's). True the
   * first time a player applies this target, false on every later apply, so a
   * pane that mounts afterwards (another tab's) replays it as a look.
   */
  claimFirstApply?: () => boolean;
};

/** The climb on screen, handed to the landscape iPad player's side panel. */
export type PlayerSidePanelClimb = {
  climb: Climb;
  /** The board the climb renders on (it can differ from the active board). */
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  /** The player shows the climb mirrored. */
  isMirrored: boolean;
  /** Opens the full logbook sheet the player hosts. */
  onOpenFullLogbook: () => void;
  /** The Logbook card's note composer, prompt event and Log a try. */
  logbookCardActions: LogbookCardActions;
};

export type PlayDrawerProps = {
  /** Opaque host surface for the board veil; panes keep their own rendering default. */
  fieldColorOverride?: string;
  /** `/play` owns the transform so its backing and content travel together. */
  swipeDismiss?: SwipeDismissAnimation;
  onClose?: () => void;
  boardConfig: BoardConfig;
  onAngleChange?: (angle: number, analyticsContext?: AnalyticsEventProperties) => void;
  /** When false, the board's angle is fixed — the angle pill is hidden. */
  isAngleAdjustable?: boolean;
  /** Open the queue list sheet (the route hosts its own QueueSheet instance so it
   *  stacks above the player; passed as a prop rather than read via useDrawerHost,
   *  which would target the host's closed-player instance). */
  onOpenQueue: () => void;
  /** When true, the displayed climb belongs to a board other than the user's
   *  active board: the wall button offers Switch to {board} (#8510), unless a
   *  board at this gym draws it (`reachableBoardKeys`). */
  boardMismatch?: boolean;
  /**
   * Board models standing at the same gym as the active board. A climb on one of
   * them gets Put on {board}, the walk, instead of Switch to {board}.
   */
  reachableBoardKeys?: ReadonlySet<string>;
  /**
   * Where Switch to {board} goes for the displayed climb's board, and what it is
   * called: the same rule `onSwitchBoard` runs, so the label and the tap name
   * one board. `labels` carries the catalogue's words (a spray wall is a
   * "Spraywall" in every locale). Omitted, the wall button offers no switch.
   */
  resolveSwitchBoard?: (boardConfig?: BoardConfig, labels?: SwitchBoardLabels) => SwitchBoardTarget | null;
  /** Switch to the climb's board (one-tap if owned, else the board picker). The
   *  drawer passes the board it resolved for the displayed climb when the
   *  mismatch was discovered from the climb rather than handed in as an
   *  override — the host has no override to read in that case. A one-tap
   *  switch hands back how it ended, so the drawer can forget the climb it
   *  kept for a switch that failed. */
  onSwitchBoard?: (boardConfig?: BoardConfig) => Promise<SwitchBoardOutcome> | void;
  /** Supplied only by the `/play` route. The persistent iPad pane omits it. */
  dismissPlayerAndWait?: DismissSurfaceAndWait;
  /** The climb to show; applied on mount and whenever `nonce` changes. */
  openTarget: PlayDrawerOpenTarget | null;
  /** Rendering context. `'route'` (default) is the full-screen `/play` modal — a
   *  pull-down gesture + the close chevron dismiss it. `'pane'` is the persistent
   *  iPad right-column pane: it's always on screen, so the dismiss gesture, the
   *  close chevron, and the grabber are all suppressed and `router.dismiss()` is
   *  never called. */
  presentation?: 'route' | 'pane';
  /** Pane mode only: include the top safe-area inset above the first screen. False
   *  when a WallStrip is docked above the pane and already owns that inset. Ignored
   *  in route mode (the modal always owns the top inset). */
  paneTopInset?: boolean;
  /** Pane mode only: what the pane shows with no climb. Defaults to the "Pick a
   *  climb" placeholder; the phone split passes the unlit board instead. */
  paneEmptyState?: ReactNode;
  /** Pane mode only: take the scroll position the full-screen player left behind
   *  when the phone split replaced it (see route-player-handoff). Only the
   *  focused tab's pane accepts, so a background tab never consumes it. */
  acceptsScrollHandoff?: boolean;
  /** Size the board from the viewport's height, with the sections below the
   *  fold. The phone split's pane keeps every control row above its bottom
   *  inset (the MiniPlayer capsule); the landscape iPad player hangs its
   *  Climb later / Share row below the fold. Everywhere else keeps the usual
   *  first screen. */
  fitBoardToHeight?: boolean;
  /**
   * The landscape iPad player's side panel (see `resolvePlayerArrangement`).
   * Rendered to the right of the board column, which narrows to make room; it
   * receives the climb on screen, or null before one resolves.
   */
  renderSidePanel?: (displayed: PlayerSidePanelClimb | null) => ReactNode;
  /**
   * Who is looking. `'anonymous'` is the signed-out reader that
   * `AnonymousClimbView` renders on the web export's read-only climb URL: the
   * board, header, grade and every below-fold read stay, and every write
   * affordance is removed (see PlayDrawerActionBar's `viewer` prop for the full
   * list and why removal beats disabling). Never reachable on native — the whole
   * anonymous branch sits behind `RELAXES_ANONYMOUS_ROUTES`, a literal `false`
   * in the native fork.
   */
  viewer?: 'member' | 'anonymous';
  /** Anonymous only: hand this URL to login. Wired to the tick prompt. */
  onSignIn?: () => void;
};
