// Renderer-agnostic queue mutations — a pure factory (no React) that owns the
// setCurrentClimb coalescer and issues all queue-session mutations over an
// injected GraphQL client. `useQueueMutations` is a thin React wrapper around
// this; tests target the factory directly (node env, no renderer).
//
// Extracted from web's
// `packages/web/app/components/persistent-session/hooks/use-queue-mutations.ts`
// so web and mobile share the coalescer and the cross-session-leak guards.
// Mobile currently wires only add / remove / setCurrent (its queue-provider);
// the party-control actions are web-only until the mobile party UI lands
// (tracked in #2414). They live here as siblings so that port is a thin diff.
//
// Two platform shapes are supported via the optional `ensureReady` seam:
//   - Web (no `ensureReady`): the session is already joined. Core mutations
//     THROW 'Not connected to session' when disconnected — preserving web's
//     exact behavior.
//   - Mobile (`ensureReady` provided): the seam resolves and joins the session
//     before mutating; returning null makes the action a silent no-op (mobile
//     keeps the solo queue purely local — sessions are created only by the
//     explicit Start button / an explicit join, never lazily here).
// Party / best-effort actions (confirmClimbOnWall, reportWallDisconnect,
// setSessionBoardSerial, setSessionBoardPath) no-op on BOTH platforms when
// there is no active session. So does setSessionRestCadence, which instead of
// swallowing errors hands them back: its callers decide what a lost write means
// for the wall (#5382).

import type { Client, RateLimitRetryEvent } from '@boardsesh/graphql-client';
import { execute } from '@boardsesh/graphql-client';
import type { ClimbQueueItemInput } from '@boardsesh/shared-schema';
import type { CurrentClimbPlacement } from '@boardsesh/queue';
import type { SessionRestCadenceInput, SetSessionRestCadencePayload } from '@boardsesh/shared-schema/generated';
import { createSetCurrentClimbCoalescer, type SetCurrentClimbArgs } from '@boardsesh/queue-runtime';
import {
  ADD_QUEUE_ITEM,
  REMOVE_QUEUE_ITEM,
  REORDER_QUEUE_ITEM,
  SET_CURRENT_CLIMB,
  SET_CURRENT_CLIMB_NOW_SLOT,
  MIRROR_CURRENT_CLIMB,
  PUBLISH_PLAYBACK_STATE,
  SET_QUEUE,
  SET_QUEUE_NOW_SLOT,
  SET_QUEUE_WITH_BASELINE,
  SET_QUEUE_WITH_BASELINE_NOW_SLOT,
  REPLACE_QUEUE_ITEM,
  CONFIRM_CLIMB_ON_WALL,
  REPORT_WALL_DISCONNECT,
  SET_SESSION_BOARD_SERIAL,
  SET_SESSION_BOARD_PATH,
  SET_SESSION_REST_CADENCE,
} from '@boardsesh/graphql/operations/queue-session';

export type PublishPlaybackStateInput = {
  climbUuid: string;
  frameIndex: number;
  /**
   * Frames our reader produced for this climb. Peers compare it against their
   * own list and stop following us when the two disagree instead of clamping
   * our index into their range (issue #3989). Required here — a publisher
   * always knows its own frame count.
   */
  frameCount: number;
  isPlaying: boolean;
  speed: number;
  paceMs: number;
  /**
   * Stable identifier for the publishing playback engine. Used by peers to
   * suppress echoes of their own publish broadcasts (the server stamps it
   * onto `PlaybackStateChanged.clientId`).
   */
  clientId: string;
};

const NOT_CONNECTED = 'Not connected to session';

/** Per-call transport options for `setSessionRestCadence`. */
export type SessionRestCadenceSendOptions = {
  /** Give up after this long (the holder's FIRE waits 2 s, then lets the beat go). */
  timeoutMs?: number;
  /** Re-send on RATE_LIMITED. Off for a FIRE: a beat claimed late is no use. */
  retryWhenRateLimited?: boolean;
};

/**
 * Does this failure mean the server doesn't know `setQueue`'s `baselineSequence`
 * argument yet (#3933)?
 *
 * graphql-js emits `Unknown argument "baselineSequence" on field
 * "Mutation.setQueue".` from `validate()`, before any resolver runs, and those
 * validation errors carry no `extensions.code` — so this has to match the
 * message. Kept deliberately narrow (the argument name AND a validation-shaped
 * phrase) so a genuine server error is never mistaken for deploy skew and
 * retried on the legacy document.
 */
function isUnknownBaselineArgumentError(error: unknown): boolean {
  const resolveMessage = () => {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    return '' as const;
  };
  const message = resolveMessage();
  if (!message.includes('baselineSequence')) {
    return false;
  }
  return /unknown argument|graphql_validation_failed|is not defined/i.test(message);
}

/**
 * The names an F3 `_NOW_SLOT` document carries that a backend without F3 does
 * not know (docs/product/current-climb-outside-queue.md, section 2).
 */
const NOW_SLOT_SCHEMA_NAMES = [
  'placement',
  'CurrentClimbPlacement',
  'historyCount',
  'initialHistoryCount',
  'currentChangedAt',
];

/**
 * Did a backend without the F3 fields reject a `_NOW_SLOT` document at
 * validation time? graphql-js reports `Unknown argument "placement" ...`,
 * `Unknown type "CurrentClimbPlacement".` or `Cannot query field
 * "historyCount" ...` before any resolver runs, with no `extensions.code`, so
 * this has to match the message. As narrow as `isUnknownBaselineArgumentError`:
 * one of the F3 names AND a validation-shaped phrase, so a genuine server error
 * is never mistaken for deploy skew and retried. Exported so the mobile join
 * (which runs its own document) applies the same rule.
 */
export function isNowSlotValidationError(error: unknown): boolean {
  const resolveMessage2 = () => {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    return '' as const;
  };
  const message = resolveMessage2();
  if (!NOW_SLOT_SCHEMA_NAMES.some((name) => message.includes(name))) {
    return false;
  }
  return /unknown argument|unknown type|cannot query field|graphql_validation_failed|is not defined/i.test(message);
}

/**
 * Every action whose transport error is swallowed here and handed to
 * `onBestEffortError`. A union rather than `string` because callers legitimately
 * branch on it — mobile reports `setSessionBoardPath` failures and dev-logs the
 * rest — and a bare `string` would let a rename here silently turn such a branch
 * into dead code.
 */
export type BestEffortAction =
  | 'setCurrentClimb'
  | 'addQueueItem'
  | 'publishPlaybackState'
  | 'confirmClimbOnWall'
  | 'reportWallDisconnect'
  | 'setSessionBoardSerial'
  | 'setSessionBoardPath';

export type QueueMutationsDeps<TItem> = {
  /** Live GraphQL client getter (web: clientRef.current; mobile: getWsClient()). */
  getClient: () => Client | null;
  /** Live active-session-id getter (web: session?.id; mobile: sessionIdRef.current). */
  getSessionId: () => string | null;
  /**
   * Platform mapper: item -> wire input. BOTH platforms delegate to
   * `toClimbQueueItemInput` from `@boardsesh/queue-react/queue-item-input`,
   * supplying only their own climb mapper — this is the single item->wire seam
   * for every write path here (addQueueItem / setCurrentClimb / setQueue /
   * replaceQueueItem; `mirrorCurrentClimb` carries no item at all). Dropping an
   * item-level field here does not just blank it: it FLAPS for the whole crew,
   * because this client rebuilds peer items without it and its next full-queue
   * write pushes the gap back to everyone. See #3927 / #3995.
   */
  toQueueItemInput: (item: TItem) => ClimbQueueItemInput;
  /**
   * Live index of `uuid` in THIS client's local queue, or -1 when it is not
   * queued here. Read at SEND time (never captured at enqueue time) for a
   * deferred ADD_QUEUE_ITEM, so the insert reproduces the order the climber
   * actually sees even when the send sat in rate-limit back-off for seconds.
   *
   * Required rather than optional: an absent implementation would silently fall
   * back to appending, which is exactly the bug (#3936). Both bindings are
   * compile-forced to supply it.
   */
  getQueuePosition: (uuid: string) => number;
  /**
   * Optional session-resolution seam. When provided (mobile), it resolves and
   * joins the session before mutating, returning the resolved id (or null to
   * no-op — mobile returns null for a null `capturedSessionId`, keeping the
   * solo queue local). When ABSENT (web), core actions throw on a
   * missing/flipped session. `capturedSessionId` is the id snapshotted at the
   * call's enqueue time; null means no session existed then.
   */
  ensureReady?: (capturedSessionId: string | null) => Promise<string | null>;
  /**
   * Last server sequence this client has APPLIED, or null when it has applied
   * none (fresh connection) — mobile reads the sync gate's `getLastSequence()`.
   *
   * `setQueue` sends it so the server can re-append any climb a party member
   * added while this payload was being composed, instead of overwriting it
   * (#3933). It MUST be the applied sequence, never a locally invented counter:
   * an add the client saw and deliberately dropped has a sequence at or below
   * the baseline and so is never resurrected.
   *
   * Read synchronously at `setQueue` call time, not after its internal awaits,
   * so it lines up with the payload the caller just composed.
   *
   * Absent (web) or null: `setQueue` sends the legacy document with no baseline
   * argument and the server keeps its wholesale-overwrite behaviour.
   */
  getBaselineSequence?: () => number | null;
  /** Sink for swallowed transport errors (best-effort actions + coalescer drains). */
  onBestEffortError?: (action: BestEffortAction, error: unknown) => void;
  /**
   * A drained `setCurrentClimb` rejected. A call that superseded an earlier one
   * resolves at once and is sent later from the coalescer's drain loop, so its
   * caller never sees this failure; this hands it over with the call's own args
   * (item, shouldAddToQueue, correlationId) so the caller can tell WHICH move
   * never landed. Fires after `onBestEffortError('setCurrentClimb', …)`. Return
   * `true` when the caller re-sends a lost `shouldAddToQueue` slot itself; the
   * coalescer then skips its own deferred queue-add (#3936). Mobile uses it to
   * re-send a move that missed the session during a reconnect, and holds the
   * slot back until then.
   */
  onSetCurrentClimbDrainError?: (error: unknown, args: SetCurrentClimbArgs<TItem>) => boolean | void;
  /**
   * Notified when a queue mutation is throttled and `execute` is backing off to
   * retry it (not on the final give-up). Web wires a debounced "catching up"
   * snackbar here so a burst of buffered adds replaying on reconnect reads as
   * pacing, not failure (#2655). Fires per mutation, per retry attempt.
   */
  onRateLimited?: (event: RateLimitRetryEvent) => void;
  /**
   * F3 now-slot mode, read at SEND time (after the session join, which runs the
   * server probe): true when the `queue-now-slot` flag is on and the connected
   * backend serves the Now slot fields. Then a request that carries `placement`
   * or `historyCount` goes out on the `_NOW_SLOT` document; otherwise every call
   * uses today's documents and sends neither. Absent (web) means always legacy.
   */
  shouldUseNowSlotDocuments?: () => boolean;
  /**
   * The backend rejected a `_NOW_SLOT` document at validation time (a rollback
   * past the F3 backend, with the request already in flight on the old socket).
   * The caller marks the connection legacy; the request is then retried once on
   * the legacy document.
   */
  onNowSlotDocumentsRejected?: (error: unknown) => void;
};

export type QueueMutationsActions<TItem> = {
  addQueueItem: (item: TItem, position?: number) => Promise<void>;
  removeQueueItem: (uuid: string) => Promise<void>;
  /**
   * Move a queued item from `oldIndex` to `newIndex` (positions in the full
   * queue array). Requires an existing session — never lazily creates one.
   * The server broadcasts a `QueueReordered` delta; callers optimistically
   * apply `DELTA_REORDER_QUEUE_ITEM` locally, whose uuid-at-oldIndex check
   * makes the echoed event a safe no-op.
   */
  reorderQueueItem: (uuid: string, oldIndex: number, newIndex: number) => Promise<void>;
  /**
   * `placement` (F3) is optional and trailing, so every other importer keeps
   * compiling unchanged. It is sent only on the `_NOW_SLOT` document; a request
   * that carries it and goes out on the legacy document (mode off at send time,
   * or the validation fallback) is sent as a legacy open, `shouldAddToQueue:
   * true`, so a backend without F3 inserts a missing climb instead of storing
   * an orphan.
   */
  setCurrentClimb: (
    item: TItem | null,
    shouldAddToQueue?: boolean,
    correlationId?: string,
    placement?: CurrentClimbPlacement,
  ) => Promise<void>;
  /**
   * Is the climber's LATEST intent for `uuid` "drop it" — set by a per-item
   * `removeQueueItem` or by a wholesale `setQueue` replace that discarded a
   * remembered add-candidate, and retracted by any later `addQueueItem`,
   * queue-adding activation, or `setQueue` payload that contains it?
   *
   * Read-only, synchronous, side-effect free. It exists so a caller-side
   * recovery can classify a LOCAL ABSENCE the same way `sendDeferredQueueAdd`
   * does. An item that has left this client's queue left for one of two very
   * different reasons:
   *   - true  — the climber dropped it. Don't resurrect it; a bare ADD would put
   *             a climb they just discarded back on the whole crew's queue.
   *   - false — a wholesale server sync REPLACED the queue (INITIAL_QUEUE_DATA
   *             from a FullSync) and wiped a not-yet-synced optimistic slot. The
   *             absence says nothing about intent, so the add must still be sent.
   * Mobile's `recoverThrottledQueueAdd` reads it for exactly that fork (#4009);
   * reimplementing the heuristic there would have to duplicate the ledger this
   * factory already keeps.
   *
   * Also false for an item a PEER removed mid-flight: that arrives as a server
   * delta, indistinguishable at this layer from a wholesale sync, so it takes
   * the send branch. Same deliberate gap `sendDeferredQueueAdd` documents.
   *
   * Latest-intent rather than ever-dropped matters because the ledger outlives
   * any one session: the factory is memoised for the QueueProvider's lifetime,
   * so an append-only answer would suppress the recovery for every climb the
   * climber cleared earlier in the app process.
   */
  wasUuidExplicitlyRemoved: (uuid: string) => boolean;
  mirrorCurrentClimb: (mirrored: boolean, expectedQueueItemUuid?: string) => Promise<void>;
  /**
   * Broadcast a playback engine state change for a multi-frame climb so party
   * peers stay in sync. Best-effort; no-op in solo (no active session).
   */
  publishPlaybackState: (input: PublishPlaybackStateInput) => Promise<void>;
  /**
   * `historyCount` (F3) is sent only on the `_NOW_SLOT` documents, same rule as
   * `setCurrentClimb`'s `placement`.
   */
  setQueue: (queue: TItem[], currentClimbQueueItem?: TItem | null, historyCount?: number | null) => Promise<void>;
  replaceQueueItem: (uuid: string, item: TItem) => Promise<void>;
  /**
   * Tell the backend this client just relayed `climbUuid` to the wall over BLE
   * so it can broadcast `WallConfirmedClimb` to the other party members.
   * Best-effort: transport errors are swallowed (the BLE send already
   * succeeded). No-op in solo.
   */
  confirmClimbOnWall: (climbUuid: string) => Promise<void>;
  /**
   * Tell the backend this client's BLE link to the wall dropped, so it can
   * broadcast `WallDisconnected` and every party member turns the lightbulb
   * off. The current climb is preserved. Best-effort; no-op in solo.
   */
  reportWallDisconnect: () => Promise<void>;
  /**
   * Record the BLE serial this client paired to as the session's
   * `lastConnectedBoardSerial` so other members can auto-connect to the same
   * physical board. Best-effort; no-op in solo.
   */
  setSessionBoardSerial: (serial: string) => Promise<void>;
  /**
   * Broadcast the session's stored boardPath so every member follows the same
   * angle/route. The caller is expected to have already pushed the URL locally
   * for instant feedback. Best-effort; no-op in solo.
   */
  setSessionBoardPath: (boardPath: string) => Promise<void>;
  /**
   * Change the session's shared rest clock (#5382). Resolves null when there is
   * no session (solo stays local), and THROWS on a transport or server error:
   * a FIRE that never landed must not move the wall, and the caller decides
   * whether to skip the beat or repair the clock. `applied: false` in the reply
   * means the change did not land; the reply's clock is the server's truth.
   */
  setSessionRestCadence: (
    input: SessionRestCadenceInput,
    options?: SessionRestCadenceSendOptions,
  ) => Promise<SetSessionRestCadencePayload | null>;
};

export function createQueueMutations<TItem>(deps: QueueMutationsDeps<TItem>): QueueMutationsActions<TItem> {
  const {
    getClient,
    getSessionId,
    toQueueItemInput,
    getQueuePosition,
    ensureReady,
    getBaselineSequence,
    onBestEffortError,
    onSetCurrentClimbDrainError,
    onRateLimited,
    shouldUseNowSlotDocuments,
    onNowSlotDocumentsRejected,
  } = deps;

  const nowSlotDocumentsEnabled = () => shouldUseNowSlotDocuments?.() === true;

  /**
   * Run `nowSlotOperation` when now-slot mode is on, else `legacyOperation`.
   * A validation error naming an F3 field marks the connection legacy and
   * retries once on the legacy document; any other error propagates.
   */
  async function runWithNowSlotFallback<TData = unknown>(
    client: Client,
    nowSlotOperation: { query: string; variables?: Record<string, unknown> } | null,
    legacyOperation: () => Promise<TData>,
  ): Promise<TData> {
    if (nowSlotOperation && nowSlotDocumentsEnabled()) {
      try {
        return await runMutation<TData>(client, nowSlotOperation);
      } catch (error) {
        if (!isNowSlotValidationError(error)) {
          throw error;
        }
        onNowSlotDocumentsRejected?.(error);
      }
    }
    return legacyOperation();
  }

  function setCurrentClimbVariables(args: SetCurrentClimbArgs<TItem>): Record<string, unknown> {
    return {
      item: args.item ? toQueueItemInput(args.item) : null,
      shouldAddToQueue: args.shouldAddToQueue,
      correlationId: args.correlationId,
    };
  }

  type Ready = { client: Client; sessionId: string };

  // Ledger of uuids the climber explicitly asked to drop. A deferred queue-add
  // whose item has left the local queue is still sent (see sendDeferredQueueAdd
  // for why), EXCEPT when it left because the climber dropped it — resurrecting
  // a climb they just removed fights them.
  //
  // Two mutations are the choke points for climber-initiated removal, and both
  // record here, so no platform wiring is needed:
  //   - `removeQueueItem` — per-item swipe/delete, mobile's clear-queue (which
  //     fires one call per queued item) and the #3934 undo leg; web's queue
  //     actions.
  //   - `setQueue` — a WHOLESALE local replace. Web's Clear button
  //     (`setQueue([])`) and mobile's playlist "replace my queue"
  //     (`setQueue([item], item)`) never touch `removeQueueItem`, so the replace
  //     diffs `addCandidateUuids` against the new queue (see the action below).
  // NOT covered, deliberately, because this layer has no signal for it: a PEER
  // removing the item mid-back-off arrives as a server delta, which is
  // indistinguishable here from a wholesale sync, so it takes the append branch.
  // Pre-existing on the superseded path, which appended unconditionally.
  //
  // Read back through the `wasUuidExplicitlyRemoved` action so callers running
  // their OWN recovery against the same fork (mobile's recoverThrottledQueueAdd,
  // #4009) consult this ledger instead of re-deriving the heuristic.
  //
  // It records the climber's LATEST intent for a uuid, not "ever dropped": every
  // path that puts the climb back — `addQueueItem`, an activation carrying a
  // queue-add, or a `setQueue` payload that contains it — forgets the entry. An
  // append-only ledger keeps answering "dropped" for the rest of the app process
  // (`useQueueMutations` memoises the factory for the QueueProvider's whole
  // lifetime, and nothing but the cap below ever deletes), so a climber who
  // cleared their queue and later re-picked one of those climbs would hit the
  // very #4009 bail this exists to prevent. Re-queueing a project you cleared is
  // ordinary, and mobile's clear-queue puts EVERY queued uuid in here at once.
  //
  // Backed by an insertion-ordered Set rather than a small ring: mobile's
  // `clearQueue` fires one `removeQueueItem` per queued item in a single burst,
  // so a 50-entry ring evicted its own earliest entries on any queue longer than
  // that and let one climb reappear on the queue the climber had just cleared.
  // The cap only stops a pathological session growing without bound — it sits
  // far above any realistic queue, and an entry costs ~40 bytes.
  const REMOVED_UUID_MEMORY = 2000;
  const removedUuids = new Set<string>();
  function rememberRemovedUuid(uuid: string): void {
    removedUuids.add(uuid);
    if (removedUuids.size > REMOVED_UUID_MEMORY) {
      const oldest = removedUuids.values().next();
      if (!oldest.done) {
        removedUuids.delete(oldest.value);
      }
    }
  }
  // The climber put it back, so the earlier drop no longer describes what they
  // want. Called from every add path BEFORE that path's own awaits, so a remove
  // that races in afterwards still records and still wins — which is what keeps
  // the #3934 undo leg alive (recovery's add forgets, the swipe during its
  // back-off re-records, the undo check reads the swipe).
  function forgetRemovedUuid(uuid: string): void {
    removedUuids.delete(uuid);
  }

  // uuids of recent activations that carried a queue-add — the only uuids a
  // deferred add ever asks about, and so all a wholesale `setQueue` needs to
  // diff against to work out what the climber just discarded (it never sees the
  // previous queue). Order matters: an activation recorded AFTER a replace is
  // not a candidate at replace time, so a climb picked after a Clear is never
  // mistaken for one the Clear discarded.
  const ADD_CANDIDATE_MEMORY = 32;
  const addCandidateUuids: string[] = [];
  function rememberAddCandidate(uuid: string): void {
    addCandidateUuids.push(uuid);
    if (addCandidateUuids.length > ADD_CANDIDATE_MEMORY) {
      addCandidateUuids.shift();
    }
  }

  // A rate-limit retry re-reads the live client, so a wait that spans a
  // dispose (offline mode on) does not resend on the dead one, which would
  // open a socket no later dispose closes. While offline mode is on the live
  // client is the inert one, and the retry fails cleanly (#6766). Every send
  // hands `execute` this getter, never the captured client itself. The
  // `?? captured` fallback is the signed-out / not-yet-built guard, not the
  // offline-mode one: with no live client the retry goes to the client the
  // send started on and fails there as it did before.
  function liveClient(captured: Client): () => Client {
    return () => getClient() ?? captured;
  }

  // Every queue mutation goes through here so the shared `execute` retry loop
  // (bounded back-off on RATE_LIMITED) and the `onRateLimited` notifier apply
  // uniformly — no per-call-site wiring.
  function runMutation<TData = unknown>(
    client: Client,
    operation: { query: string; variables?: Record<string, unknown> },
  ): Promise<TData> {
    // With no notifier, execute's own default timeout and retry options apply.
    return onRateLimited
      ? execute<TData>(liveClient(client), operation, { onRateLimited })
      : execute<TData>(liveClient(client), operation);
  }

  // Mobile's `ensureReady` runs JOIN_SESSION on whichever client is current
  // when the join goes out, so every mobile send reads the client again AFTER
  // it. A client read before the await can have been disposed while the join
  // ran (offline mode on → off), and graphql-ws opens a fresh, never-joined
  // socket for an operation started on a disposed client: "Must be in a
  // session", on a socket the next offline-mode cut does not close either.

  // Core mutating actions. Web (no ensureReady) THROWS when disconnected;
  // mobile (ensureReady) silently no-ops by returning null. `allowCreate`
  // historically let mobile lazily create a session on add / setCurrent;
  // mobile's seam no longer creates (solo stays local), so today the flag only
  // controls whether ensureReady is consulted at all on a null captured id.
  async function resolveCore({ allowCreate }: { allowCreate: boolean }): Promise<Ready | null> {
    const client = getClient();
    const captured = getSessionId();
    if (!ensureReady) {
      if (!client || !captured) {
        throw new Error(NOT_CONNECTED);
      }
      return { client, sessionId: captured };
    }
    if (!client) {
      return null;
    }
    if (!allowCreate && !captured) {
      return null;
    }
    const sessionId = await ensureReady(captured);
    if (!sessionId) {
      return null;
    }
    const joinedClient = getClient();
    return joinedClient ? { client: joinedClient, sessionId } : null;
  }

  // Party / best-effort actions: no-op on BOTH platforms when there's no active
  // session (never lazily create just to take control / confirm a wall send).
  async function resolveCurrent(): Promise<Ready | null> {
    const client = getClient();
    const captured = getSessionId();
    if (!client || !captured) {
      return null;
    }
    if (!ensureReady) {
      return { client, sessionId: captured };
    }
    const sessionId = await ensureReady(captured);
    const joinedClient = getClient();
    return sessionId && joinedClient ? { client: joinedClient, sessionId } : null;
  }

  // Serialize-and-supersede SET_CURRENT_CLIMB. `getContext` snapshots the
  // session id at enqueue; the captured value flows through sendArgs /
  // sendDeferredQueueAdd so a session that flips mid-flight neither resurrects
  // a stale climb nor fires a queue-add against the wrong session.
  const coalescer = createSetCurrentClimbCoalescer<string | null, TItem>({
    getContext: () => getSessionId(),
    sendArgs: async (args, capturedSessionId) => {
      // Web intentionally broadcasts a null item to clear the current climb;
      // mobile never does, and must not lazily create a session just to send a
      // null — so only the ensureReady (mobile) path short-circuits on null.
      if (ensureReady && !args.item) {
        return;
      }
      let client = getClient();
      if (!client) {
        if (ensureReady) {
          return;
        }
        throw new Error(NOT_CONNECTED);
      }
      if (ensureReady) {
        // Mobile: a null captured id means "no session" — the seam returns
        // null and the send is dropped (solo stays local). A concrete captured
        // id that no longer matches the live session means it flipped
        // mid-flight; drop rather than apply a stale setCurrent to the new
        // session.
        const sessionId = await ensureReady(capturedSessionId);
        if (!sessionId) {
          return;
        }
        if (capturedSessionId !== null && getSessionId() !== capturedSessionId) {
          return;
        }
        client = getClient();
        if (!client) {
          return;
        }
      } else if (!capturedSessionId || getSessionId() !== capturedSessionId) {
        // Web: already-joined, never creates — a missing OR flipped captured
        // session is fatal (throws), unlike mobile which lazily creates above.
        throw new Error(NOT_CONNECTED);
      }
      const variables = setCurrentClimbVariables(args);
      const sendClient = client;
      await runWithNowSlotFallback(
        sendClient,
        args.placement === undefined
          ? null
          : { query: SET_CURRENT_CLIMB_NOW_SLOT, variables: { ...variables, placement: args.placement } },
        () =>
          runMutation(sendClient, {
            query: SET_CURRENT_CLIMB,
            // A placement-carrying open on the legacy document is a legacy open:
            // a backend without F3 must insert a missing climb, never store an orphan.
            variables:
              args.placement === undefined ? variables : { ...variables, shouldAddToQueue: args.item !== null },
          }),
      );
    },
    sendDeferredQueueAdd: async (item, capturedSessionId) => {
      let client = getClient();
      if (!client || !capturedSessionId || getSessionId() !== capturedSessionId) {
        return;
      }
      if (ensureReady) {
        // capturedSessionId is concrete, so this only joins — but honour a null
        // return (session ended between the loss and this send) and bail rather
        // than fire an ADD against a dead session, mirroring the sendArgs path.
        const sessionId = await ensureReady(capturedSessionId);
        if (!sessionId) {
          return;
        }
        client = getClient();
        if (!client) {
          return;
        }
      }
      const input = toQueueItemInput(item);
      // Read the position AFTER the session guards (a dead-session bail costs
      // nothing) and live rather than at enqueue time — a drained add can fire
      // seconds later, after reorders.
      const position = getQueuePosition(input.uuid);
      if (position < 0) {
        // The item is no longer in this client's local queue. Two very different
        // reasons, and only one of them means "don't send":
        //
        // - The climber dropped it, by a per-item remove or by replacing the
        //   whole queue. Honour that; a bare ADD would resurrect a climb they
        //   just discarded onto the whole crew's queue.
        if (removedUuids.has(input.uuid)) {
          return;
        }
        // - A wholesale server sync replaced the queue. The activation that
        //   started this coalesced burst was itself an add, so the server
        //   answered it with a FullSync, which INITIAL_QUEUE_DATA applies by
        //   REPLACING the local queue — wiping the not-yet-sent optimistic slot
        //   seconds before the rate-limited drain rejects. Dropping the add here
        //   is precisely the bug (#3936): the crew never gets the climb and the
        //   picker's pick vanishes. Send it without a position; the server
        //   appends, which is no worse than the pre-fix behaviour and at least
        //   the crew gets the climb.
        await runMutation(client, { query: ADD_QUEUE_ITEM, variables: { item: input } });
        return;
      }
      // The local index counts the items ahead of it that the server already
      // has, so the insert reproduces this client's order. When an earlier item
      // has not landed yet the index overshoots and the server clamps to an
      // append (addQueueItem in the backend resolver) — degrading to the old
      // behaviour rather than to a wrong position. Correct for both optimistic
      // conventions (insert-after-current on activation, append on
      // peek-promotion) without the coalescer knowing which one ran.
      await runMutation(client, { query: ADD_QUEUE_ITEM, variables: { item: input, position } });
    },
    onDrainError: (error, args) => {
      onBestEffortError?.('setCurrentClimb', error);
      return onSetCurrentClimbDrainError?.(error, args) === true;
    },
    onDeferredQueueAddError: (error) => onBestEffortError?.('addQueueItem', error),
  });

  return {
    addQueueItem: async (item, position) => {
      // Putting it back retracts any earlier drop, and before the session guards
      // for the same reason `removeQueueItem` records before them.
      forgetRemovedUuid(toQueueItemInput(item).uuid);
      const ready = await resolveCore({ allowCreate: true });
      if (!ready) {
        return;
      }
      await runMutation(ready.client, {
        query: ADD_QUEUE_ITEM,
        variables: { item: toQueueItemInput(item), position },
      });
    },

    removeQueueItem: async (uuid) => {
      // Recorded before the session guards: a remove that no-ops for want of a
      // session is still the climber saying "drop this", and a deferred add
      // must not resurrect it.
      rememberRemovedUuid(uuid);
      const ready = await resolveCore({ allowCreate: false });
      if (!ready) {
        return;
      }
      await runMutation(ready.client, { query: REMOVE_QUEUE_ITEM, variables: { uuid } });
    },

    reorderQueueItem: async (uuid, oldIndex, newIndex) => {
      const ready = await resolveCore({ allowCreate: false });
      if (!ready) {
        return;
      }
      await runMutation(ready.client, { query: REORDER_QUEUE_ITEM, variables: { uuid, oldIndex, newIndex } });
    },

    setCurrentClimb: async (item, shouldAddToQueue, correlationId, placement) => {
      // Only an activation that carries a queue-add can ever produce a deferred
      // ADD, so only those uuids need tracking for the wholesale-replace diff.
      // Such an activation is also the climber asking for the climb back, so it
      // retracts any earlier drop of the same uuid — otherwise a climb they
      // cleared an hour ago is still "dropped" when this activation's own
      // recovery asks (#4009).
      if (item !== null && shouldAddToQueue) {
        const activatedUuid = toQueueItemInput(item).uuid;
        rememberAddCandidate(activatedUuid);
        forgetRemovedUuid(activatedUuid);
      }
      // Web throws upfront when disconnected (no ensureReady); mobile enqueues
      // and lets the coalescer's sendArgs resolve / create the session.
      if (!ensureReady && (!getClient() || !getSessionId())) {
        throw new Error(NOT_CONNECTED);
      }
      await coalescer.enqueue(
        placement === undefined
          ? { item, shouldAddToQueue, correlationId }
          : { item, shouldAddToQueue, correlationId, placement },
      );
    },

    wasUuidExplicitlyRemoved: (uuid) => removedUuids.has(uuid),

    mirrorCurrentClimb: async (mirrored, expectedQueueItemUuid) => {
      const ready = await resolveCore({ allowCreate: false });
      if (!ready) {
        return;
      }
      await runMutation(ready.client, { query: MIRROR_CURRENT_CLIMB, variables: { mirrored, expectedQueueItemUuid } });
    },

    publishPlaybackState: async (input) => {
      // Solo (no active session): the playback engine runs entirely on the
      // local client, so there's nothing to broadcast. Silently no-op so the
      // engine can call this unconditionally on every state change.
      const ready = await resolveCurrent();
      if (!ready) {
        return;
      }
      try {
        await runMutation(ready.client, { query: PUBLISH_PLAYBACK_STATE, variables: { input } });
      } catch (error) {
        // Best-effort — losing one broadcast just means peers briefly run out
        // of sync until the next event. Don't surface to user.
        onBestEffortError?.('publishPlaybackState', error);
      }
    },

    setQueue: async (queue, currentClimbQueueItem, historyCount) => {
      const queueInputs = queue.map(toQueueItemInput);
      // Read the baseline SYNCHRONOUSLY, before any await, so it describes what
      // the caller knew when it handed over this payload (#3933). Reading it
      // after `resolveCore` — which can await a session join — lets a peer add
      // that landed during that wait advance the gate past what the payload
      // contains: the server then sees no window to merge and the replace drops
      // the very climb this exists to save. The baseline has to track the
      // payload in both directions — too new drops peer adds, too old
      // resurrects climbs the climber deliberately replaced away — and call
      // time is when the payload was composed.
      const baselineSequence = getBaselineSequence?.() ?? null;
      // A wholesale replace is climber intent exactly like a per-item remove —
      // web's Clear button and mobile's playlist "replace my queue" both land
      // here and never touch `removeQueueItem`. Any recent activation missing
      // from the new queue was just discarded, so its deferred add must not
      // resurrect it. Recorded before the session guards: a replace that no-ops
      // for want of a session is still the climber saying "drop these".
      // (Mobile passes only the resolved items here, so an unresolved
      // placeholder reads as discarded — harmless, since the ledger is
      // consulted only once the item has also left the local queue, and an
      // activation is always a resolved climb.)
      // The mirror image of the same intent: a uuid the payload DOES contain is
      // one the climber just asserted belongs in their queue, so it retracts any
      // earlier drop (#4009). Runs first, so a uuid that is both a stale
      // add-candidate and absent from the payload still ends up recorded.
      for (const queueInput of queueInputs) {
        forgetRemovedUuid(queueInput.uuid);
      }
      if (addCandidateUuids.length > 0) {
        const nextUuids = new Set(queueInputs.map((queueInput) => queueInput.uuid));
        for (const candidate of addCandidateUuids) {
          if (!nextUuids.has(candidate)) {
            rememberRemovedUuid(candidate);
          }
        }
      }
      const ready = await resolveCore({ allowCreate: false });
      if (!ready) {
        return;
      }
      const variables = {
        queue: queueInputs,
        currentClimbQueueItem: currentClimbQueueItem ? toQueueItemInput(currentClimbQueueItem) : undefined,
      };
      const resolveSetQueue = () => {
        if (historyCount == null) {
          return null;
        }
        if (baselineSequence !== null) {
          return {
            query: SET_QUEUE_WITH_BASELINE_NOW_SLOT,
            variables: {
              ...variables,
              baselineSequence,
              historyCount,
            },
          };
        }
        return {
          query: SET_QUEUE_NOW_SLOT,
          variables: {
            ...variables,
            historyCount,
          },
        };
      };
      const nowSlotOperation = resolveSetQueue();
      await runWithNowSlotFallback(ready.client, nowSlotOperation, async () => {
        if (baselineSequence !== null) {
          try {
            await runMutation(ready.client, {
              query: SET_QUEUE_WITH_BASELINE,
              variables: { ...variables, baselineSequence },
            });
            return;
          } catch (error) {
            // A backend that predates the `baselineSequence` argument rejects the
            // whole document at validation time. That is a deploy-skew artefact,
            // not a user error — retry once on the legacy document so nobody's
            // Clear button or playlist activation hard-fails during a rollout.
            // Any other failure (rate limit, transport, auth) propagates.
            if (!isUnknownBaselineArgumentError(error)) {
              throw error;
            }
          }
        }
        await runMutation(ready.client, { query: SET_QUEUE, variables });
      });
    },

    replaceQueueItem: async (uuid, item) => {
      const ready = await resolveCore({ allowCreate: false });
      if (!ready) {
        return;
      }
      await runMutation(ready.client, {
        query: REPLACE_QUEUE_ITEM,
        variables: { uuid, item: toQueueItemInput(item) },
      });
    },

    confirmClimbOnWall: async (climbUuid) => {
      const ready = await resolveCurrent();
      if (!ready) {
        return;
      }
      try {
        await runMutation(ready.client, { query: CONFIRM_CLIMB_ON_WALL, variables: { climbUuid } });
      } catch (error) {
        onBestEffortError?.('confirmClimbOnWall', error);
      }
    },

    reportWallDisconnect: async () => {
      const ready = await resolveCurrent();
      if (!ready) {
        return;
      }
      try {
        await runMutation(ready.client, { query: REPORT_WALL_DISCONNECT, variables: {} });
      } catch (error) {
        onBestEffortError?.('reportWallDisconnect', error);
      }
    },

    setSessionBoardSerial: async (serial) => {
      const ready = await resolveCurrent();
      if (!ready) {
        return;
      }
      try {
        await runMutation(ready.client, { query: SET_SESSION_BOARD_SERIAL, variables: { serial } });
      } catch (error) {
        onBestEffortError?.('setSessionBoardSerial', error);
      }
    },

    setSessionBoardPath: async (boardPath) => {
      const ready = await resolveCurrent();
      if (!ready) {
        return;
      }
      try {
        await runMutation(ready.client, { query: SET_SESSION_BOARD_PATH, variables: { boardPath } });
      } catch (error) {
        onBestEffortError?.('setSessionBoardPath', error);
      }
    },

    setSessionRestCadence: async (input, options = {}) => {
      const ready = await resolveCurrent();
      if (!ready) {
        return null;
      }
      const { timeoutMs, retryWhenRateLimited = true } = options;
      const result = await execute<{ setSessionRestCadence: SetSessionRestCadencePayload }>(
        liveClient(ready.client),
        { query: SET_SESSION_REST_CADENCE, variables: { input } },
        {
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
          ...(retryWhenRateLimited ? {} : { rateLimitRetries: 0 }),
          ...(onRateLimited ? { onRateLimited } : {}),
        },
      );
      return result.setSessionRestCadence;
    },
  };
}
