import type { QueueContentSnapshot } from '../../lib/queue-undo';
import type { WidgetMirrorEvent } from '../../../modules/live-activity/src/index';
import { createContext, useContext } from 'react';
import type {
  ClimbAuthoredPatch,
  QueueState,
  QueueAction,
  ClimbQueueItem,
  PlaylistSuggestionSource,
  QueueAddPlacement,
  SetCurrentClimbOptions,
} from '@boardsesh/queue';
import type { PublishPlaybackStateInput, SessionRestCadenceSendOptions } from '@boardsesh/queue-react';
import type { SessionRestCadenceInput, SetSessionRestCadencePayload } from '@boardsesh/shared-schema/generated';
import type { PlaybackStateChangedEvent, SessionSummary, SessionUser, UserBoard } from '@boardsesh/shared-schema';
import type { AppWorkoutInitialSeed, SessionLiveStatsEvent } from '../../lib/graphql/operations';
import type { CurrentChangeClock } from '../../lib/ble/stale-current-hold';
export type { AppWorkoutInitialSeed } from '../../lib/graphql/operations';

/** What triggered a queue reorder — attribution for `SHARED_EVENTS.QueueReordered`. */
export type QueueReorderSource = 'drag' | 'play-next';

/**
 * Which queue-sheet control cleared the queue — attribution for
 * `SHARED_EVENTS.QueueCleared`: the edit mode's Clear, or the header's ⋯ menu.
 */
export type QueueClearSource = 'edit' | 'menu';

export type WidgetNavigationOptions = { sendMutation?: boolean };

/** A Next the climber did not press: the rest timer moving the wall on its own. */
export type NextClimbCaller = 'rest_timer';

export type EndSessionOptions = {
  notes?: string;
  /**
   * Awaited just before END_SESSION, with the session marked as ending locally.
   * The in-session screen passes the queued-tick wait here (#6903); it lives
   * outside the queue hooks so they never load the native offline engine.
   * Errors are swallowed: the session ends whatever it does.
   */
  beforeEnd?: (sessionId: string) => Promise<void>;
};

export type StartSessionConfig = {
  appWorkoutId?: string;
  appWorkoutSeed?: AppWorkoutInitialSeed;
  audience?: 'public' | 'unlisted' | 'followers' | 'invite_only';
  name?: string;
  goal?: string;
  color?: string;
  discoverable?: boolean;
  isPermanent?: boolean;
  /**
   * "Show this session live". Defaults to public; only an explicit `false`
   * reaches the server, so a session started with the switch on sends the same
   * input it always did.
   */
  isPublic?: boolean;
};

type QueueContextValue = {
  state: QueueState;
  dispatch: React.Dispatch<QueueAction>;
  sessionId: string | null;
  setSessionId: (id: string | null) => void;
  /** Most recently published physical board serial for this session, if any. */
  lastConnectedBoardSerial: string | null;
  /** Our own participant id for the active session (marks "you" in rosters). */
  participantId: string | null;
  /**
   * Whether the session's current climb is confirmed lit on a physical wall by
   * any member. Flipped on by `WallConfirmedClimb` (a member relayed the climb
   * over BLE) and off by `WallDisconnected` (a member's BLE link dropped). Drives
   * the lightbulb's lit indicator; the current climb is never cleared by either.
   */
  isSessionWallLit: boolean;
  /**
   * When the current climb last became a different climb (#4979,
   * docs/product/current-climb-outside-queue.md section 6). Read by the Bluetooth
   * auto-sender's stale-climb hold. Stamped for the current queue-item uuid; it
   * changes identity only when that uuid changes or a FullSync reseeds it.
   */
  lastCurrentChange: CurrentChangeClock;
  /**
   * Queue a climb. Resolves `'cancelled'` when the climb belongs to another
   * board and the climber backed out of the cross-board prompt — callers that
   * sequence something on the add (activating the climb, closing a sheet)
   * should await it; fire-and-forget callers can `void` it.
   *
   * `placement: 'next'` slots it right behind the climb on the wall instead of
   * at the bottom. The index is derived inside the provider from live state, so
   * a cross-board prompt can't stale it. Most callers want the default `'end'`.
   */
  addToQueue: (item: ClimbQueueItem, options?: { placement?: QueueAddPlacement }) => Promise<'added' | 'cancelled'>;
  /**
   * Jump a climb to the slot right behind the current one.
   *
   * A climb that is already in the queue MOVES rather than being duplicated, so
   * the crew isn't left deleting a stale copy further down. Pass
   * `queueItemUuid` when the action came from a queue row — it names the exact
   * slot, which matters when the same climb is queued twice.
   *
   * - `'added'` — it wasn't queued, so it was inserted; a climb on the wall
   *   named without its `queueItemUuid` gets a repeat copy right behind it
   * - `'moved'` — it was queued elsewhere and jumped the line
   * - `'unchanged'` — it was already up next, or `queueItemUuid` named the slot
   *   on the wall
   * - `'cancelled'` — the climber backed out of the cross-board prompt
   */
  playNext: (target: {
    item: ClimbQueueItem;
    queueItemUuid?: string;
  }) => Promise<'added' | 'moved' | 'unchanged' | 'cancelled'>;
  removeFromQueue: (uuid: string) => void;
  /**
   * Remove several queue items in one intent. The wire sends share the
   * serialized queue lane, so `restoreQueueItems` lands after them.
   */
  removeQueueItems: (uuids: readonly string[]) => void;
  /** Merge an Undo against live state when its serialized removal finishes. */
  restoreQueueItems: (before: QueueContentSnapshot, removedUuids: ReadonlySet<string>, scope: string) => void;
  /** `source` is analytics attribution only — a drag in the queue sheet vs a Play next. */
  reorderQueue: (uuid: string, oldIndex: number, newIndex: number, options?: { source?: QueueReorderSource }) => void;
  /** `source` is analytics attribution only — the edit mode's Clear vs the header's ⋯ menu. */
  clearQueue: (options?: { source?: QueueClearSource }) => void;
  /**
   * Replace the entire queue (optimistic local UPDATE_QUEUE + best-effort party
   * sync). `historyCount` is the History / Up next line while nothing is current
   * (F3); left out, such a payload is all Up next. A current climb's index is
   * the line whatever it says.
   */
  setQueue: (queue: ClimbQueueItem[], currentClimbQueueItem?: ClimbQueueItem | null, historyCount?: number) => void;
  /**
   * Read the live queue, current climb and usable playlist source without
   * subscribing to state. Stable
   * identity (backed by the internal stateRef), so action-only consumers — e.g.
   * playlist activation deciding whether replacing the queue would clear future
   * items — can read the latest queue at tap time without re-rendering on every
   * queue change.
   */
  getQueueSnapshot: () => {
    /** Live session identity, for actions that must reject a stale session callback. */
    sessionId?: string | null;
    queue: ClimbQueueItem[];
    currentClimbQueueItem: ClimbQueueItem | null;
    /** F3 now-slot mode: the History / Up next line. Null or absent in legacy mode. */
    historyCount?: number | null;
    playlistSuggestionSource: PlaylistSuggestionSource | null;
  };
  /**
   * Add a batch to Up next, in batch order, leaving the current climb where it is.
   *
   * `placement` (default `'end'`) is where the batch lands: `'end'` at the bottom
   * of Up next (a list's Play last), `'next'` at the top of it, right behind the
   * climb on the wall (a list's Play next). Climbs already queued are not moved:
   * the batch goes in as new queue items either way.
   *
   * Returns how many items actually landed: the batch is clamped to
   * `MAX_SYNCED_QUEUE_ITEMS` so a bulk add can't grow the queue past the size the
   * party backend's `setQueue` accepts (it throws rather than truncating).
   *
   * `activateFirstWhenIdle` (default **false**) lets the caller open on the first
   * added climb when nothing is current — the workout generator's contract.
   * The playlist Play next / Play last rows leave it off: an add must never take
   * the crew's wall. It can only fill an empty pointer, never move one that is set.
   */
  appendQueueItems: (
    items: ClimbQueueItem[],
    options?: { activateFirstWhenIdle?: boolean; placement?: QueueAddPlacement },
  ) => number;
  /**
   * F3 Replay from here: the History entry `queueItemUuid` names, when the long-
   * press menu should offer Replay from here for it. Null outside now-slot mode,
   * with nothing current, and for any row that is not History. Reads live state
   * without subscribing, like `getQueueSnapshot`.
   */
  findReplayFromHereItem: (queueItemUuid: string) => ClimbQueueItem | null;
  setCurrentClimb: (item: ClimbQueueItem, options?: SetCurrentClimbOptions) => void;
  /**
   * Correct every queued copy of a climb its setter just saved again (name,
   * holds, draft state). `setCurrentClimb` deliberately leaves an item that is
   * already current untouched, and never rewrites a slot already in the queue,
   * so without this a climb published from the editor keeps reading as a draft.
   * Local-only; touches neither the queue order nor the party session.
   */
  refreshAuthoredClimb: (climbUuid: string, patch: ClimbAuthoredPatch) => void;
  /** `caller` names a Next the climber did not press (the `Set Active Climb` trigger). */
  nextClimb: (caller?: NextClimbCaller) => void;
  previousClimb: () => void;
  /** Resolves true only when the server accepted the orientation. */
  mirrorCurrentClimb: (mirrored: boolean, queueItemUuid: string) => Promise<boolean>;
  dispatchWidgetMirror: (event: Extract<WidgetMirrorEvent, { kind: 'confirmed' }>) => Promise<boolean>;
  /**
   * Select the absolute native navigation target with its correlation ID.
   * iOS already publishes natively; Android requests the existing JS mutation
   * path with sendMutation. Defaults to local-only to preserve iOS behavior.
   */
  dispatchWidgetNavigation: (item: ClimbQueueItem, correlationId: string, options?: WidgetNavigationOptions) => void;
  /** Replace the playlist suggestion source that drives swipe-through climbs. */
  setPlaylistSuggestionSource: (source: PlaylistSuggestionSource | null) => void;
  /** Refresh the suggestion source in place (no-op unless it matches the active one). */
  /** True when the source replaced the active one; false when it was stale and ignored. */
  refreshPlaylistSuggestionSource: (source: PlaylistSuggestionSource) => boolean;
  /**
   * Reset the active session locally. Pass `{ notifyServer: true }` on an
   * intentional leave (e.g. switching sessions) to emit LEAVE_SESSION so peers
   * see the departure immediately instead of after the disconnect grace timer.
   */
  clearSession: (options?: { notifyServer?: boolean; isOperationCurrent?: () => boolean }) => Promise<void>;
  /**
   * End the active session. An optional recap (`notes`) is trimmed and sent only
   * when non-empty; the returned SessionSummary echoes it back for the summary
   * screen. Resolves null when there's no active session or the mutation failed.
   * `beforeEnd` runs after the session is marked as ending locally (so a remote
   * SessionEnded during it is suppressed) and before END_SESSION; see
   * EndSessionOptions.
   */
  endSession: (options?: EndSessionOptions) => Promise<SessionSummary | null>;
  /**
   * Explicitly create a session with optional config (name, goal, etc.).
   * Returns the new sessionId, or null if there is no active board or the
   * mutation failed. No-op (returns existing id) when a session is live.
   */
  startSession: (config?: StartSessionConfig) => Promise<string | null>;
  /**
   * Join an existing session created by someone else (party mode). Switches the
   * active board to the session's board, sets + persists the sessionId, and
   * opens realtime subscriptions. Invite confirmations require server
   * acceptance of the expected board before changing local state.
   * No-ops if already in this session. Differs from
   * `startSession`, which *reads* the active board to create a new session;
   * `joinSession` *writes* the active board from the session's boardPath.
   */
  joinSession: (
    sessionId: string,
    opts: { boardPath: string; expectedBoardPath?: string; userBoard: UserBoard; isOperationCurrent?: () => boolean },
  ) => Promise<boolean>;
  /**
   * Broadcast the session's boardPath so every party member follows the same
   * angle/board. Best-effort; a true no-op in solo (never creates a session).
   */
  setSessionBoardPath: (boardPath: string) => Promise<void>;
  /**
   * Broadcast that this phone successfully wrote a climb to the physical wall.
   * The local wall-confirm bus is handled by the Bluetooth provider; this
   * mutation notifies party peers through the session subscription.
   */
  confirmClimbOnWall: (climbUuid: string) => Promise<void>;
  /**
   * Broadcast that this phone's BLE link to the wall dropped so every member
   * turns the lightbulb off (the current climb is preserved). Best-effort;
   * a true no-op in solo (never creates a session).
   */
  reportWallDisconnect: () => Promise<void>;
  /**
   * Store the connected board serial on the active session so native peers can
   * reconnect to the same physical wall without showing the picker.
   */
  setSessionBoardSerial: (serial: string) => Promise<void>;
  /** Subscribe to transient PlaybackStateChanged events that never reach the
   * queue reducer. Returns an unsubscribe function. */
  subscribeToPlaybackEvents: (listener: (event: PlaybackStateChangedEvent) => void) => () => void;
  /** Broadcast local route-playback state to party peers. Best-effort; no-op solo. */
  publishPlaybackState: (input: PublishPlaybackStateInput) => Promise<void>;
  /**
   * Change the session's shared rest clock (#5382). Null with no session;
   * throws on a transport error, so the caller decides what a lost write means.
   */
  setSessionRestCadence: (
    input: SessionRestCadenceInput,
    options?: SessionRestCadenceSendOptions,
  ) => Promise<SetSessionRestCadencePayload | null>;
};

export const QueueContext = createContext<QueueContextValue | null>(null);

/**
 * QueueProvider intentionally exposes several narrow hooks. Pick the smallest
 * subscription that matches the read:
 * - useQueue(): legacy/full reducer state plus actions; use only when state shape is required.
 * - useQueueData(): the live queue + current climb item, without the rest of state; for the play drawer / queue sheet.
 * - useQueueActions(): stable command surface for enqueue/session/playback writes.
 * - useQueueSessionId(): rare session-id changes for structural chrome.
 * - useQueueSessionControls(): session id, serial/wall controls, and the member-userId set for party surfaces.
 * - useQueueLiveStats(): high-frequency live stats and roster updates.
 * - useIsSharedSession(): "is anyone else here" — browse-by-default gating.
 * - useIsCrewSession(): the same roster answer without the browse rollout flag — the wall-driver rule.
 * - useActiveClimbUuid(): row-level active-climb highlighting.
 * - useHasActiveClimb(): presence-only bottom chrome metrics.
 * - usePlaylistSuggestionSource(): playlist peek/suggestion navigation.
 */
type QueueSessionControlContextValue = Pick<
  QueueContextValue,
  | 'sessionId'
  | 'participantId'
  | 'lastConnectedBoardSerial'
  | 'isSessionWallLit'
  | 'confirmClimbOnWall'
  | 'reportWallDisconnect'
  | 'setSessionBoardSerial'
> & {
  /**
   * Stable DB user UUIDs of the current session's members (including me). Used to
   * id-match the board-presence holder against "someone in my session" so the
   * lightbulb lights only for a session member's BLE link, not any board holder.
   * Empty when solo. Memoized by the sorted-id set so the ≤1/2s party push doesn't
   * churn its identity.
   */
  sessionMemberUserIds: ReadonlySet<string>;
};

export const QueueSessionControlContext = createContext<QueueSessionControlContextValue | null>(null);

/**
 * Session identity and transition state. It updates on session transitions,
 * including a solo clear, and stays stable across normal queue mutations
 * and party pushes. Consumed by high-fanout *structural*
 * readers — the tab layout (which renders every tab inline), the board adapter,
 * and the session screen — so a queue change can't cascade a re-render through
 * the whole navigation tree. Narrower than QueueSessionControlContext, which
 * also churns on board-serial / wall-lit changes.
 */
type QueueSessionIdContextValue = {
  sessionId: string | null;
  /** Includes explicit session transitions before their render commits. */
  getCurrentSessionId?: () => string | null;
  getSessionContextRevision?: () => number;
  /** Committed revision for consumers that start new operations. */
  sessionContextRevision?: number;
  isSessionLeavePending?: () => boolean;
  /** A saved crew was verified, removed, or confirmed absent. */
  sessionAuthorityReady?: boolean;
  accountId?: string | null;
  /** Scope for Undo offers: session, physical board configuration and account. */
  undoScope: string;
};

export const QueueSessionIdContext = createContext<QueueSessionIdContextValue | null>(null);

/**
 * The session's board path (`/b/{slug}` or the positional tuple), '' outside a
 * session. Its own context, read by the player to tell when a crewmate moved
 * the session to another board at the gym (#7076); it changes only when the
 * session's board does.
 */
export const QueueSessionBoardPathContext = createContext<string>('');

export function useSessionBoardPath(): string {
  return useContext(QueueSessionBoardPathContext);
}

/**
 * Whether the cold-start queue restore has landed for this viewer: the saved
 * solo queue came back, or there was nothing to bring back. A bare boolean
 * that flips once per launch (and again after a sign-in or sign-out), in the
 * same render as the restored climb, so a reader can tell the restore's change
 * of current from the climber's own. Read by `LastPickWatcher`. False outside
 * the provider, where no current change is the restore's.
 */
export const QueueRestoredContext = createContext<boolean>(false);

export function useQueueRestored(): boolean {
  return useContext(QueueRestoredContext);
}

/**
 * Live session analytics + presence, split out of the main QueueContext so the
 * ≤1/2s `SessionStatsUpdated` party push (and roster deltas) re-renders only the
 * session screen — not every `useQueue()` consumer (climb list, persistent bar,
 * tab layout, board adapter, bluetooth provider, drawer host, live-activity
 * bridge). Consumed solely by SessionScreen + InSessionView.
 */
type QueueLiveStatsContextValue = {
  /**
   * Live aggregate stats for the active session, pushed over `sessionUpdates`
   * (the `SessionStatsUpdated` event) as ticks are logged. Null until the first
   * push arrives (or when there's no session).
   */
  liveStats: SessionLiveStatsEvent | null;
  /**
   * Connected participants in the active session. Seeded from the JOIN_SESSION
   * response and kept current via UserJoined/UserLeft/UserPresenceChanged.
   */
  sessionUsers: SessionUser[];
};

export const QueueLiveStatsContext = createContext<QueueLiveStatsContextValue | null>(null);

/**
 * "Is anyone else in this session with me" — a single boolean whose identity
 * flips ONLY across the solo ↔ crew boundary (`shouldDefaultToBrowse`).
 *
 * Its consumers are the surfaces that decide whether a gesture browses or takes
 * the wall: the play drawer's swipes and the climb list's row taps. Both are
 * hot — the climb list re-renders a virtualized FlashList, the drawer re-renders
 * board art — so neither can subscribe to {@link QueueLiveStatsContext}, whose
 * value is recreated by every ≤1/2s `SessionStatsUpdated` push and by every
 * presence delta. Deriving the boolean HERE means a fifth climber joining, a
 * peer's presence flapping, or a stats push costs those surfaces nothing: the
 * value only changes when the answer does.
 */
type QueueSharedSessionContextValue = {
  isSharedSession: boolean;
  /**
   * The roster half of `isSharedSession` alone: someone else is in this session,
   * past the arming dwell, whatever the `shared-session-browse` flag says. The
   * flag gates how GESTURES behave in a crew; it must never gate who may move a
   * crew's wall, or every armed phone in a flag-off crew could advance it.
   * Read through `useIsCrewSession` by the wall-driver rule
   * (`lib/session-timer/driver-rule.ts`).
   */
  isCrewSession: boolean;
};

export const QueueSharedSessionContext = createContext<QueueSharedSessionContextValue | null>(null);

/**
 * Active-climb selector context. Changes identity ONLY when the active climb's
 * uuid changes, so the climb list (which highlights the active row) stops
 * re-rendering on every unrelated queue mutation or party push.
 */
type QueueActiveClimbContextValue = {
  activeClimbUuid: string | null;
};

export const QueueActiveClimbContext = createContext<QueueActiveClimbContextValue | null>(null);

/**
 * Boolean "is any climb currently active" selector. Identity changes ONLY when a
 * climb appears/disappears (none↔some) — NOT when navigating *between* climbs.
 * Consumed by bottom-chrome metrics (climbs, discover, You screens) so navigating
 * climbs in the play drawer no longer re-renders those whole tab screens.
 */
type QueueHasActiveClimbContextValue = {
  hasActiveClimb: boolean;
};

export const QueueHasActiveClimbContext = createContext<QueueHasActiveClimbContextValue | null>(null);

/**
 * Live queue data — the queue array plus the current climb item — split out so
 * the ~1040-line play drawer and the always-mounted queue sheets subscribe to
 * just the queue and stop re-rendering on session/wall-lit/roster churn. The
 * reducer spreads state on every update, so `state.queue` and
 * `state.currentClimbQueueItem` keep their identity across those unrelated
 * updates; the value is memoized on exactly that pair.
 */
type QueueDataContextValue = {
  queue: ClimbQueueItem[];
  currentClimbQueueItem: ClimbQueueItem | null;
  /** Server-bound participant who last changed the current queue item. */
  currentChangedBy?: string | null;
  /** Current mover projected through the session roster, excluding this participant. */
  currentClimbMover?: { username: string; avatarUrl: string | null } | null;
  /**
   * F3 now-slot mode: the History / Up next line while nothing is current
   * (`upNextStart` reads it). Null or absent in legacy mode, which every reader
   * then treats exactly as today.
   */
  historyCount?: number | null;
  /** F3 now-slot mode is on: History rows can be replayed from. Absent reads as off. */
  nowSlotMode?: boolean;
};

export const QueueDataContext = createContext<QueueDataContextValue | null>(null);

/**
 * Stable queue actions, split out so consumers that only dispatch actions (e.g.
 * the climb list's add-to-queue) don't subscribe to the whole reducer `state`.
 * Holds everything in QueueContextValue except volatile state and selector-only
 * values. Playlist suggestion state lives in QueuePlaylistSuggestionContext so
 * playlist activation does not wake every action-only consumer in the tab tree.
 */
type QueueActionsContextValue = Omit<
  QueueContextValue,
  | 'state'
  | 'dispatch'
  | 'sessionId'
  | 'setSessionId'
  | 'lastConnectedBoardSerial'
  | 'participantId'
  | 'isSessionWallLit'
  | 'lastCurrentChange'
>;

export const QueueActionsContext = createContext<QueueActionsContextValue | null>(null);

type QueuePlaylistSuggestionContextValue = {
  playlistSuggestionSource: PlaylistSuggestionSource | null;
};

export const QueuePlaylistSuggestionContext = createContext<QueuePlaylistSuggestionContextValue | null>(null);

export function useQueue(): QueueContextValue {
  const context = useContext(QueueContext);
  if (!context) {
    throw new Error('useQueue must be used within QueueProvider');
  }
  return context;
}

export function useQueueSessionControls(): QueueSessionControlContextValue {
  const context = useContext(QueueSessionControlContext);
  if (!context) {
    throw new Error('useQueueSessionControls must be used within QueueProvider');
  }
  return context;
}

export function useQueueSessionId(): QueueSessionIdContextValue {
  const context = useContext(QueueSessionIdContext);
  if (!context) {
    throw new Error('useQueueSessionId must be used within QueueProvider');
  }
  return context;
}

export function useQueueLiveStats(): QueueLiveStatsContextValue {
  const context = useContext(QueueLiveStatsContext);
  if (!context) {
    throw new Error('useQueueLiveStats must be used within QueueProvider');
  }
  return context;
}

/**
 * True when a party session is joined AND at least one other climber is on the
 * roster — the condition under which browse-shaped gestures default to
 * view-only. See {@link QueueSharedSessionContext}.
 */
export function useIsSharedSession(): boolean {
  const context = useContext(QueueSharedSessionContext);
  if (!context) {
    throw new Error('useIsSharedSession must be used within QueueProvider');
  }
  return context.isSharedSession;
}

/**
 * True when another climber is in this session with me, past the arming dwell —
 * the crew test for "may my timer move the wall", independent of the browse
 * rollout flag. See {@link QueueSharedSessionContext}.
 */
export function useIsCrewSession(): boolean {
  const context = useContext(QueueSharedSessionContext);
  if (!context) {
    throw new Error('useIsCrewSession must be used within QueueProvider');
  }
  return context.isCrewSession;
}

export function useActiveClimbUuid(): string | null {
  const context = useContext(QueueActiveClimbContext);
  if (!context) {
    throw new Error('useActiveClimbUuid must be used within QueueProvider');
  }
  return context.activeClimbUuid;
}

export function useHasActiveClimb(): boolean {
  const context = useContext(QueueHasActiveClimbContext);
  if (!context) {
    throw new Error('useHasActiveClimb must be used within QueueProvider');
  }
  return context.hasActiveClimb;
}

export function useQueueData(): QueueDataContextValue {
  const context = useContext(QueueDataContext);
  if (!context) {
    throw new Error('useQueueData must be used within QueueProvider');
  }
  return context;
}

export function useQueueActions(): QueueActionsContextValue {
  const context = useContext(QueueActionsContext);
  if (!context) {
    throw new Error('useQueueActions must be used within QueueProvider');
  }
  return context;
}

/**
 * Returns the active playlist suggestion source, or null when no playlist
 * continuation is active. A missing context still throws: in-tree "no source"
 * is represented by `null`, while no provider means the hook was misused.
 */
export function usePlaylistSuggestionSource(): PlaylistSuggestionSource | null {
  const context = useContext(QueuePlaylistSuggestionContext);
  if (!context) {
    throw new Error('usePlaylistSuggestionSource must be used within QueueProvider');
  }
  return context.playlistSuggestionSource;
}

export type {
  QueueContextValue,
  QueueSessionControlContextValue,
  QueueSessionIdContextValue,
  QueueLiveStatsContextValue,
  QueueSharedSessionContextValue,
  QueueActiveClimbContextValue,
  QueueHasActiveClimbContextValue,
  QueueDataContextValue,
  QueueActionsContextValue,
  QueuePlaylistSuggestionContextValue,
};
