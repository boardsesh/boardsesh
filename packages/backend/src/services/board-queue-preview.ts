import { canReadClimbContent } from './board-session-privacy';
import { canAccessResourceWithoutLink } from './privacy';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { BoardQueuePreview, BoardQueuePreviewItem, ClimbQueueItem, QueueState } from '@boardsesh/shared-schema';
import { upNextStart } from '@boardsesh/queue';
import { db } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { pubsub, type QueueEventHook } from '../pubsub';
import { roomManager } from './room-manager';
import { isBoardAnonReadable } from '../graphql/resolvers/board-presence/shared';
import {
  buildEmptyBoardQueuePreview,
  isPublicActiveSession,
  readBoardSessionPreviewGate,
  readAttestedMergedPreviewSources,
  resolveMergedSessionPreviewBoardId,
} from './board-queue-preview-tombstone';
import { LoggedStack } from '../utils/logged-stack';
import { logger } from '../utils/logger';

// The tombstone + gate-2 session-visibility helpers live in their own module
// so `RoomManager` can import the tombstone without a module cycle (this
// module imports `roomManager` for queue-state reads). Re-exported here so
// every other consumer keeps a single import point.
export {
  buildEmptyBoardQueuePreview,
  isPublicActiveSession,
  publishBoardQueuePreviewTombstoneForBoard,
  publishBoardQueuePreviewTombstoneForSession,
} from './board-queue-preview-tombstone';

/**
 * Board queue preview — the redacted, board-keyed "Up next" bridge between
 * membership-gated party sessions (keyed by session UUID) and anonymous
 * public displays (gym kiosks, keyed by boardId).
 *
 * Privacy is enforced at BUILD time, in one place (`resolvePublicPreviewSessionForBoard`),
 * for every surface — the query resolver, the subscription seed, and the live
 * producer all route through it:
 *
 * 1. The board must be readable by a signed-out holder of its link (Public or
 *    Unlisted, or a system-owned shared per-config board) —
 *    `isBoardAnonReadable`. Who may SUBSCRIBE is the resolver gate's call: the
 *    board id alone takes the no-link reading, so an Unlisted board's preview
 *    reaches only a caller who also presents its uuid.
 * 2. The bound session must be `board_sessions.is_public = true` AND still
 *    `status = 'active'`. This deliberately widens `is_public`'s meaning from
 *    "appears in discovery" to "queue observable on public displays"
 *    (user-approved product decision; documented in the SDL).
 *
 * Redaction is total: `toBoardQueuePreviewItem` constructs items field-by-field
 * from the climb catalog data carried on the queue item — addedBy /
 * addedByUser / tickedBy and any other user-identifying fields never reach the
 * preview. Never spread a ClimbQueueItem here.
 */

/** Maximum number of upcoming items exposed on a preview. */
export const BOARD_QUEUE_PREVIEW_UP_NEXT_CAP = 10;

/** Trailing debounce for the live producer, coalescing queue-mutation bursts. */
export const BOARD_QUEUE_PREVIEW_DEBOUNCE_MS = 250;

/**
 * Redact one queue item down to climb-catalog display fields. Explicit
 * field-by-field construction (never a spread) so a new field added to
 * ClimbQueueItem can never leak into the anonymous preview by default.
 */
export function toBoardQueuePreviewItem(item: ClimbQueueItem): BoardQueuePreviewItem {
  return {
    queueItemUuid: item.uuid,
    climbUuid: item.climb.uuid,
    name: item.climb.name ?? null,
    grade: item.climb.difficulty ?? null,
    // Grade palettes are still client/theme-specific, so the server leaves
    // this nullable until a shared color contract exists (mirrors
    // reportBoardClimb's BoardPresenceClimb.gradeColor).
    gradeColor: null,
    frames: item.climb.frames ?? null,
    angle: item.climb.angle ?? null,
    setter: item.climb.setter_username ?? null,
  };
}

/**
 * Build the redacted preview snapshot from a session's queue state. Pure —
 * gates must already have been applied by the caller. `upNext` is the items
 * strictly after the current one, or from the History / Up next line on when
 * no current item is present in it (F3: `upNextStart` from `@boardsesh/queue`,
 * so History stays out of the kiosk's Up next after the current climb is
 * removed), capped at BOARD_QUEUE_PREVIEW_UP_NEXT_CAP; `queueLength` is the
 * uncapped total.
 */
export function buildBoardQueuePreview(boardId: number, queueState: QueueState): BoardQueuePreview {
  const { queue, currentClimbQueueItem, historyCount } = queueState;
  const firstUpNext = upNextStart(queue, currentClimbQueueItem, historyCount);
  const upNext = queue.slice(firstUpNext, firstUpNext + BOARD_QUEUE_PREVIEW_UP_NEXT_CAP).map(toBoardQueuePreviewItem);
  return {
    boardId,
    current: currentClimbQueueItem ? toBoardQueuePreviewItem(currentClimbQueueItem) : null,
    upNext,
    queueLength: queue.length,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Resolve the session whose queue may be publicly previewed for a board, or
 * null when there is none. Applies BOTH privacy gates (see module docs).
 *
 * Binding resolution: the live Redis reverse key (`board:{id}:session`,
 * stamped by reportBoardClimb, 12h TTL) wins; when it's absent (expired,
 * Redis-less multi-instance, pre-deploy sessions) fall back to the newest
 * active `board_sessions` row for the board. When the live binding points at
 * an ACTIVE session, that session decides the preview outright: public → its
 * queue, private → null. It never falls through past an active private
 * session — surfacing some *other* session's queue while a private one holds
 * the wall would be both wrong and a privacy leak. An ENDED (or deleted)
 * bound session is different: bindings are TTL'd and never cleared on
 * session end, so the key can keep pointing at a dead session for hours. A
 * dead session holds no privacy claim on the wall — treat the binding as
 * stale and fall through, so a wall hand-off to a new session (no climb sent
 * on it yet) doesn't blank kiosks until the new session's first send.
 *
 * `options.anonReadableVerified` skips the gate-1 board query when the
 * caller has ALREADY verified `isBoardAnonReadable(boardId) === true` for
 * this request (the anonymous resolver path, where passing
 * `requireReadablePresenceBoard` implies it) — never pass it on any other basis.
 */
export async function resolvePublicPreviewSessionForBoard(
  boardId: number,
  options: { anonReadableVerified?: boolean } = {},
): Promise<string | null> {
  if (!options.anonReadableVerified && !(await isBoardAnonReadable(boardId))) {
    return null;
  }

  const boundSessionId = await pubsub.getBoardSession(String(boardId));
  if (boundSessionId) {
    const boundSession = await readBoardSessionPreviewGate(boundSessionId);
    if (boundSession && boundSession.status === 'active') {
      return boundSession.isPublic ? boundSessionId : null;
    }
    // Ended/deleted bound session → stale binding; fall through (see above).
  }

  // A public-only admin merge can leave a config-path session bound solely
  // to the former board in Redis. Read those attested bindings without moving
  // them; the canonical live binding above always keeps precedence.
  const inheritedIds: string[] = [];
  for (const source of await readAttestedMergedPreviewSources(boardId)) {
    const sessionId = await pubsub.getBoardSession(String(source.id));
    if (sessionId && (await pubsub.getSessionBoard(sessionId)) === String(source.id)) {
      inheritedIds.push(sessionId);
    }
  }
  if (inheritedIds.length) {
    const sessions = await db
      .select({ id: dbSchema.boardSessions.id, boardId: dbSchema.boardSessions.boardId })
      .from(dbSchema.boardSessions)
      .where(and(inArray(dbSchema.boardSessions.id, inheritedIds), eq(dbSchema.boardSessions.status, 'active')))
      .orderBy(desc(dbSchema.boardSessions.lastActivity), desc(dbSchema.boardSessions.id));
    let publicSessionId: string | null = null;
    for (const session of sessions) {
      if (session.boardId !== null && session.boardId !== boardId) {
        continue;
      }
      const gate = await readBoardSessionPreviewGate(session.id);
      if (!gate || gate.status !== 'active') {
        continue;
      }
      if (!gate.isPublic) {
        return null;
      }
      publicSessionId ??= session.id;
    }
    if (publicSessionId) {
      return publicSessionId;
    }
  }

  // Durable fallback: newest active public session linked to this board.
  const [row] = await db
    .select({ id: dbSchema.boardSessions.id })
    .from(dbSchema.boardSessions)
    .where(
      and(
        eq(dbSchema.boardSessions.boardId, boardId),
        eq(dbSchema.boardSessions.status, 'active'),
        eq(dbSchema.boardSessions.isPublic, true),
      ),
    )
    .orderBy(desc(dbSchema.boardSessions.lastActivity))
    .limit(1);
  return row?.id && (await canAccessResourceWithoutLink('session', row.id, null)) ? row.id : null;
}

/**
 * The current redacted preview snapshot for a board, or null when no publicly
 * previewable session is bound. Shared by the `boardQueuePreview` query and
 * the subscription's seed yield. `options` is forwarded to
 * `resolvePublicPreviewSessionForBoard` (see its gate-1 skip contract).
 * A resolver may supply its already-verified matching boardUuid so public
 * climb details on that Unlisted spray layout remain visible to its holder.
 * Producers omit it; their copied payload only wakes authorized subscribers.
 */
export async function getBoardQueuePreviewSnapshot(
  boardId: number,
  options: { anonReadableVerified?: boolean; boardUuid?: string | null } = {},
): Promise<BoardQueuePreview | null> {
  const sessionId = await resolvePublicPreviewSessionForBoard(boardId, options);
  if (!sessionId) {
    return null;
  }
  const queueState = await roomManager.getQueueState(sessionId);
  const preview = buildBoardQueuePreview(boardId, queueState);
  const redact = async (item: BoardQueuePreviewItem): Promise<BoardQueuePreviewItem> =>
    (await canReadClimbContent(item.climbUuid, null, options.boardUuid))
      ? item
      : {
          queueItemUuid: item.queueItemUuid,
          climbUuid: item.climbUuid,
          name: null,
          frames: null,
          setter: null,
          grade: null,
          gradeColor: null,
          angle: null,
        };
  return {
    ...preview,
    current: preview.current ? await redact(preview.current) : null,
    upNext: await Promise.all(preview.upNext.map(redact)),
  };
}

/**
 * Re-derive one board's preview from scratch and publish it: the snapshot of
 * whichever session `resolvePublicPreviewSessionForBoard` picks NOW, or an
 * empty tombstone when none qualifies.
 *
 * For changes that are not queue events but can change which session a kiosk
 * should show, such as a session's `is_public` flip. Resolving instead of
 * patching covers every way a kiosk can have picked the session up: the Redis
 * board binding AND the durable `board_sessions.board_id` fallback. Gate 1
 * runs first, so nothing is ever published on a board that is not anonymously
 * readable, not even a tombstone.
 */
export async function republishBoardQueuePreviewForBoard(boardId: number): Promise<void> {
  if (!(await isBoardAnonReadable(boardId))) {
    return;
  }
  const snapshot = await getBoardQueuePreviewSnapshot(boardId, { anonReadableVerified: true });
  pubsub.publishBoardQueuePreview(String(boardId), snapshot ?? buildEmptyBoardQueuePreview(boardId));
}

/**
 * `republishBoardQueuePreviewForBoard` for every board a session can be
 * previewed on: its Redis session→board binding and its durable `board_id`
 * column (the preview's fallback source). Call it after writing a session's
 * `is_public`: flipped private, kiosks clear (or move on to another public
 * session on the wall); flipped public, they re-seed with its queue.
 */
export async function republishBoardQueuePreviewsForSession(
  sessionId: string,
  durableBoardId: number | null,
): Promise<void> {
  const boardIds = new Set<number>();
  for (const candidate of [Number(await pubsub.getSessionBoard(sessionId)), durableBoardId]) {
    if (candidate != null && Number.isSafeInteger(candidate) && candidate > 0) {
      boardIds.add(candidate);
    }
  }
  await Promise.all([...boardIds].map((boardId) => republishBoardQueuePreviewForBoard(boardId)));
}

/**
 * Gate + build + publish one preview for a session (the live producer's
 * debounce target). Exported for tests.
 *
 * Concurrency note: the forward binding (session→board) alone isn't enough —
 * another session can have taken the wall since this session's binding was
 * stamped (bindings expire by TTL, they're never cleared on hand-off). So we
 * confirm the board's reverse binding still points at THIS session before
 * publishing; a superseded session's queue mutations must not clobber the
 * preview of the session actually on the wall.
 */
export async function publishBoardQueuePreviewForSession(sessionId: string): Promise<void> {
  const boardId = await pubsub.getSessionBoard(sessionId);
  if (!boardId) {
    return;
  }

  const boundSessionId = await pubsub.getBoardSession(boardId);
  if (boundSessionId !== sessionId) {
    return;
  }

  if (!(await isBoardAnonReadable(Number(boardId)))) {
    const canonicalBoardId = await resolveMergedSessionPreviewBoardId(sessionId, Number(boardId));
    if (canonicalBoardId === null || !(await isPublicActiveSession(sessionId))) {
      return;
    }
    // A merge cannot take the wall from an existing public or private incumbent.
    if ((await resolvePublicPreviewSessionForBoard(canonicalBoardId)) !== sessionId) {
      return;
    }
    await republishBoardQueuePreviewForBoard(canonicalBoardId);
    return;
  }
  if (!(await isPublicActiveSession(sessionId))) {
    return;
  }

  // Queue copies can outlive an item's audience. Use the same current climb
  // authorization as the initial query instead of publishing copied metadata.
  const snapshot = await getBoardQueuePreviewSnapshot(Number(boardId));
  if (snapshot) {
    pubsub.publishBoardQueuePreview(boardId, snapshot);
  }
}

/**
 * Register the live board-queue-preview producer on the queue-event hook.
 * Wired once at backend bootstrap (`server.ts`), next to the APNs hook.
 *
 * Publisher-side semantics are correct here: the hook fires only on the
 * instance that originated the queue mutation, and the board-queue channel
 * itself Redis-fans-out the published preview to every instance's
 * subscribers — one mutation, one publish, cluster-wide delivery.
 *
 * Debounce: trailing, per session — a burst of queue mutations (multi-add,
 * reorder drags) coalesces into a single snapshot publish `debounceMs` after
 * the last event. The pending-timer map cannot leak: every timer deletes its
 * own entry when it fires, and the returned unregister function clears any
 * timers still pending (tests / shutdown).
 *
 * `PlaybackStateChanged` is skipped: it reuses the room's sequence number and
 * can fire up to 3600/min without ever changing queue membership or order.
 *
 * @returns unregister function (removes the hook and cancels pending timers).
 */
export function registerBoardQueuePreviewHook(
  options: {
    debounceMs?: number;
  } = {},
): () => void {
  const debounceMs = options.debounceMs ?? BOARD_QUEUE_PREVIEW_DEBOUNCE_MS;
  const pendingBySession = new Map<string, ReturnType<typeof setTimeout>>();

  const hook: QueueEventHook = (sessionId, event) => {
    if (event.__typename === 'PlaybackStateChanged') {
      return;
    }

    const existingTimer = pendingBySession.get(sessionId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      pendingBySession.delete(sessionId);
      publishBoardQueuePreviewForSession(sessionId).catch((error: unknown) => {
        logger.error(
          `[BoardQueuePreview] publish failed for session ${sessionId}:`,
          error instanceof Error ? new LoggedStack(error) : error,
        );
      });
    }, debounceMs);
    // Don't hold the process open for a pending preview publish.
    if (typeof timer === 'object') {
      timer.unref?.();
    }
    pendingBySession.set(sessionId, timer);
  };

  const removeHook = pubsub.addQueueEventHook(hook);

  return () => {
    removeHook();
    for (const timer of pendingBySession.values()) {
      clearTimeout(timer);
    }
    pendingBySession.clear();
  };
}
