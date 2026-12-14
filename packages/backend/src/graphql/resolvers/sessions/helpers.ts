import {
  projectSessionBoardPath,
  queueItemUserIds,
  redactSessionUsers,
  redactQueueItem,
  sessionVisibleUserIds,
} from '../../../services/board-session-privacy';
import type { ConnectionContext, ClimbQueueItem, SessionUser } from '@boardsesh/shared-schema';
import { roomManager } from '../../../services/room-manager';
import type { Session as SessionDbRow } from '../../../db/schema';

/**
 * The trimmed `queueState` shape that every Session-returning resolver
 * embeds. Matches the GraphQL `QueueState` type; deliberately omits the
 * RoomManager-internal `version` field which never flows to the wire.
 */
type SessionQueueState = {
  sequence: number;
  stateHash: string;
  stateHashOrdered?: string | null;
  queue: ClimbQueueItem[];
  currentClimbQueueItem: ClimbQueueItem | null;
  historyCount?: number | null;
  currentChangedAt?: string | null;
  currentChangedBy?: string | null;
};

/**
 * Optional pre-resolved values that callers pass in to skip the helper's
 * internal Redis lookups. Used when the resolver already knows a field —
 * `joinSession` has fresh `users`/`queueState`/`name`.
 *
 * Convention: an explicit `null` (or any value) is a real override and skips
 * the fetch. `undefined` (or key absent) triggers the fetch. So pre-resolved
 * but legitimately-null values like `lastConnectedBoardSerial: null` are
 * honoured, while `name: undefined` still defers to `sessionData.name`.
 */
export type SessionPayloadInputs = {
  users?: SessionUser[];
  // `null` is a real override — used by the `session` query's non-member
  // preview path to redact the queue without a Redis lookup. `undefined`
  // (key absent) still triggers the fetch, per the module convention above.
  queueState?: SessionQueueState | null;
  sessionData?: SessionDbRow | null;
  lastConnectedBoardSerial?: string | null;
  leaderConnectionId?: string | null;
  name?: string | null;
  boardPath?: string;
  isLeader?: boolean;
  clientId?: string | null;
  participantId?: string;
  // `null` is a real override — used by the `session` query's non-member
  // preview path to redact the creator's user id. Members otherwise get it
  // from `sessionData.createdByUserId`. See the field's SDL description for
  // why the redaction is worth the extra input key even though the
  // non-member roster already carries every *present* member's `userId`.
  createdByUserId?: string | null;
};

/**
 * Use the caller-supplied override when present (including legitimate-null
 * values like a freshly-cleared driver), otherwise lazily run the fetcher.
 * Keeps `Promise.all` callsites readable — `inputs.X !== undefined ?
 * Promise.resolve(inputs.X) : roomManager.getX(...)` repeated six times is
 * mostly punctuation.
 */
function override<T>(value: T | undefined, fetch: () => Promise<T>): Promise<T> {
  return value !== undefined ? Promise.resolve(value) : fetch();
}

/**
 * Build the Session GraphQL payload, fanning the independent Redis reads into
 * a single `Promise.all`. Replaces the verbatim
 * `id`/`name`/`boardPath`/`users`/`queueState`/`isLeader`/...-shaped return
 * objects in every Session-returning resolver. Pass `inputs.X` to short-
 * circuit a specific lookup when the caller already has the value.
 */
export async function buildSessionPayload(
  sessionId: string,
  ctx: ConnectionContext,
  inputs: SessionPayloadInputs = {},
) {
  // `leaderConnectionId` only feeds the `isLeader` computation. When the
  // caller already knows `isLeader` (joinSession, queries.session), the
  // fetched value would be discarded — short-circuit to skip the Redis
  // round-trip entirely. Otherwise fall through to the standard override
  // path (with `inputs.leaderConnectionId` honoured if supplied).
  const leaderFetch =
    inputs.isLeader !== undefined
      ? Promise.resolve<string | null>(null)
      : override(inputs.leaderConnectionId, () => roomManager.getSessionLeaderConnectionId(sessionId));

  const [users, queueState, sessionData, lastConnectedBoardSerial, leaderConnectionId] = await Promise.all([
    override(inputs.users, () => roomManager.getSessionUsers(sessionId)),
    override(inputs.queueState, () => roomManager.getQueueState(sessionId)),
    override(inputs.sessionData, () => roomManager.getSessionById(sessionId)),
    override(inputs.lastConnectedBoardSerial, () => roomManager.getSessionBoardSerial(sessionId)),
    leaderFetch,
  ]);

  const createdByUserId = inputs.createdByUserId ?? sessionData?.createdByUserId;
  // One lookup (one session-board read, one query) names, or not, everyone the
  // payload carries: the roster, who added and ticked each queue item, and the
  // host. A climber who stays anonymous on boards they don't own is unnamed
  // when the session's board is not theirs.
  const visible = await sessionVisibleUserIds(
    [
      ...users.map((user) => user.userId),
      ...(queueState
        ? queueItemUserIds(
            queueState.currentClimbQueueItem
              ? [...queueState.queue, queueState.currentClimbQueueItem]
              : queueState.queue,
          )
        : []),
      createdByUserId,
    ],
    ctx.userId,
    sessionId,
  );

  const resolveCreatedByUserId = () => {
    if (createdByUserId && visible.has(createdByUserId)) {
      if (inputs.createdByUserId !== undefined) {
        return inputs.createdByUserId;
      }
      return sessionData?.createdByUserId ?? null;
    }
    return null;
  };
  return {
    id: sessionId,
    // `|| null` (not `??`) on the nullable-string fallback keeps parity with
    // the pre-helper resolvers, which all coerced empty string to null.
    // Treats `sessionData.name === ''` the same as `name === null` —
    // consistent with the `goal` / `color` fields a few lines below.
    name: inputs.name !== undefined ? inputs.name : sessionData?.name || null,
    // `inputs.boardPath` is the joiner's own `joinSession` argument, echoed back.
    boardPath: await projectSessionBoardPath(
      inputs.boardPath !== undefined ? inputs.boardPath : sessionData?.boardPath || '',
      ctx.userId,
      { presentedByViewer: inputs.boardPath !== undefined },
    ),
    users: await redactSessionUsers(users, ctx.userId, sessionId, visible),
    queueState: queueState
      ? {
          sequence: queueState.sequence,
          stateHash: queueState.stateHash,
          stateHashOrdered: queueState.stateHashOrdered ?? null,
          queue: await Promise.all(
            queueState.queue.map((item) => redactQueueItem(item, ctx.userId, sessionId, visible)),
          ),
          currentClimbQueueItem: queueState.currentClimbQueueItem
            ? await redactQueueItem(queueState.currentClimbQueueItem, ctx.userId, sessionId, visible)
            : null,
          historyCount: queueState.historyCount ?? null,
          currentChangedAt: queueState.currentChangedAt ?? null,
          currentChangedBy: queueState.currentChangedBy ?? null,
        }
      : null,
    isLeader: inputs.isLeader !== undefined ? inputs.isLeader : leaderConnectionId === ctx.connectionId,
    lastConnectedBoardSerial,
    clientId: inputs.clientId !== undefined ? inputs.clientId : ctx.connectionId,
    participantId: inputs.participantId ?? ctx.participantId ?? ctx.connectionId ?? '',
    goal: sessionData?.goal || null,
    notes: sessionData?.notes || null,
    // `isPublic` defaults to `true` when `sessionData` is null. The null path
    // is a brief race during session cleanup (the in-memory session still
    // exists but the DB row has just been deleted) — defaulting open here
    // matches the pre-helper behaviour every Session-returning resolver used.
    // Don't "fix" this to `false`: it would flip visibility for any live
    // subscriber that observes a Session payload during the cleanup window.
    isPublic: sessionData?.isPublic ?? true,
    startedAt: sessionData?.startedAt?.toISOString() || null,
    endedAt: sessionData?.endedAt?.toISOString() || null,
    isPermanent: sessionData?.isPermanent ?? false,
    color: sessionData?.color || null,
    // `??` (not `||`): the creator id is an opaque UUID, so there is no
    // empty-string-means-absent convention to honour here the way `name` /
    // `goal` have one.
    createdByUserId: resolveCreatedByUserId(),
  };
}
