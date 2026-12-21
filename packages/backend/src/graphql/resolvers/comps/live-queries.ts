import { eq } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { BoardUpcomingComp, CompLiveSnapshot } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { subscribeBoardComp, subscribeCompStaff, type CompLiveMessage } from '../../../pubsub/comp-live-channel';
import { isGymCompsEnabled } from '../../../services/gym-comps-flag';
import { canAccessResourceWithoutLink } from '../../../services/privacy';
import { UUIDSchema } from '../../../validation/schemas';
import { createEagerAsyncIterator } from '../shared/async-iterators';
import { applyRateLimit } from '../shared/helpers';
import { withSubscriptionCleanup } from '../shared/managed-subscription';
import { resolveCompRole } from './access';
import { findBoardByUuid, loadBoardUpcomingComp, viewerMayReadCompAt, type BoardRef } from './live-board';
import { boardSnapshotFor, loadStaffSnapshot } from './live-publish';

/**
 * The live comp reads (docs/product/gym-comps.md, "Live snapshot"):
 *
 * - `boardComp(boardUuid)`, query and subscription: the public snapshot of the
 *   comp a board shows, for the kiosk and anyone who may read the board. Names
 *   only with consent, rungs only once lit, never a draft.
 * - `boardUpcomingComp(boardUuid)`: the board's live or next comp, cached for
 *   5 minutes per board.
 * - `compLive(compUuid)`, subscription only: the same snapshot with every name,
 *   for the comp's hosts and judges. A separate stream, so a staff copy never
 *   travels on the board's channel.
 *
 * Every read answers null while the `gym-comps` flag is off and for anything
 * the caller may not see. Subscriptions subscribe first, then seed, and check
 * access again before every event; losing access yields null and ends.
 */

const RATE_LIMIT_BOARD_COMP = 30;
const RATE_LIMIT_COMP_LIVE = 30;

function viewerIdOf(ctx: ConnectionContext): string | null {
  return ctx.isAuthenticated && ctx.userId ? ctx.userId : null;
}

function parseUuid(value: unknown): string | null {
  const parsed = UUIDSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The snapshot as of now: `serverTime` is stamped when it leaves, for the kiosk's clock offset. */
function stamped(snapshot: CompLiveMessage): CompLiveMessage {
  return snapshot ? { ...snapshot, serverTime: new Date().toISOString() } : null;
}

/** A board the viewer may read without a link, or null. */
async function readableBoard(boardUuid: unknown, viewerId: string | null): Promise<BoardRef | null> {
  const uuid = parseUuid(boardUuid);
  const board = uuid ? await findBoardByUuid(uuid) : null;
  if (!board || !(await canAccessResourceWithoutLink('board', board.uuid, viewerId))) {
    return null;
  }
  return board;
}

/** Whether the viewer may see this public snapshot on this board: the comp's gym and the board. */
async function viewerMaySee(snapshot: CompLiveMessage, board: BoardRef, viewerId: string | null): Promise<boolean> {
  if (!snapshot) {
    return canAccessResourceWithoutLink('board', board.uuid, viewerId);
  }
  const [comp] = await db
    .select({ gymId: dbSchema.comps.gymId, boardId: dbSchema.comps.boardId, status: dbSchema.comps.status })
    .from(dbSchema.comps)
    .where(eq(dbSchema.comps.uuid, snapshot.comp.uuid))
    .limit(1);
  if (!comp || comp.status === 'draft') {
    return false;
  }
  return viewerMayReadCompAt(comp, board.uuid, viewerId);
}

async function boardCompFor(board: BoardRef, viewerId: string | null): Promise<CompLiveSnapshot | null> {
  const snapshot = await boardSnapshotFor(board.id);
  return snapshot && (await viewerMaySee(snapshot, board, viewerId)) ? snapshot : null;
}

async function boardComp(_: unknown, args: { boardUuid: string }, ctx: ConnectionContext) {
  await applyRateLimit(ctx, RATE_LIMIT_BOARD_COMP, 'boardComp');
  if (!(await isGymCompsEnabled())) {
    return null;
  }
  const viewerId = viewerIdOf(ctx);
  const board = await readableBoard(args.boardUuid, viewerId);
  return board ? boardCompFor(board, viewerId) : null;
}

async function boardUpcomingComp(
  _: unknown,
  args: { boardUuid: string },
  ctx: ConnectionContext,
): Promise<BoardUpcomingComp | null> {
  await applyRateLimit(ctx, RATE_LIMIT_BOARD_COMP, 'boardUpcomingComp');
  if (!(await isGymCompsEnabled())) {
    return null;
  }
  const viewerId = viewerIdOf(ctx);
  const board = await readableBoard(args.boardUuid, viewerId);
  const cached = board ? await loadBoardUpcomingComp(board) : null;
  // The cache is per board; the gym check is per viewer, so it runs every time.
  // The cached comp stands on this board, so its board id is `board.id`.
  if (
    !board ||
    !cached ||
    !(await viewerMayReadCompAt({ gymId: cached.gymId, boardId: board.id }, board.uuid, viewerId))
  ) {
    return null;
  }
  return cached.upcoming;
}

const boardCompSubscription = withSubscriptionCleanup(async function* (
  lifetime,
  _: unknown,
  args: { boardUuid: string },
  ctx: ConnectionContext,
) {
  await applyRateLimit(ctx, RATE_LIMIT_BOARD_COMP, 'boardComp');
  const viewerId = viewerIdOf(ctx);
  const board = (await isGymCompsEnabled()) ? await readableBoard(args.boardUuid, viewerId) : null;
  if (!board) {
    yield { boardComp: null };
    return;
  }
  const iterable = await lifetime.own(
    createEagerAsyncIterator<CompLiveMessage>(
      (push) => subscribeBoardComp(board.uuid, push),
      `boardComp:${board.uuid}`,
    ),
  );
  const iterator = iterable[Symbol.asyncIterator]();
  try {
    yield { boardComp: stamped(await boardCompFor(board, viewerId)) };
    for (let result = await iterator.next(); !result.done; result = await iterator.next()) {
      if (!(await isGymCompsEnabled()) || !(await canAccessResourceWithoutLink('board', board.uuid, viewerId))) {
        yield { boardComp: null };
        return;
      }
      // A comp at a gym this viewer may not see reads as no comp; the stream stays open.
      const visible = await viewerMaySee(result.value, board, viewerId);
      yield { boardComp: visible ? stamped(result.value) : null };
    }
  } finally {
    await iterator.return?.(undefined);
  }
});

const compLiveSubscription = withSubscriptionCleanup(async function* (
  lifetime,
  _: unknown,
  args: { compUuid: string },
  ctx: ConnectionContext,
) {
  await applyRateLimit(ctx, RATE_LIMIT_COMP_LIVE, 'compLive');
  const viewerId = viewerIdOf(ctx);
  const compUuid = parseUuid(args.compUuid);
  const [comp] =
    compUuid && viewerId && (await isGymCompsEnabled())
      ? await db.select().from(dbSchema.comps).where(eq(dbSchema.comps.uuid, compUuid)).limit(1)
      : [];
  if (!comp || !(await resolveCompRole(comp, viewerId))) {
    yield { compLive: null };
    return;
  }
  const iterable = await lifetime.own(
    createEagerAsyncIterator<CompLiveMessage>((push) => subscribeCompStaff(comp.uuid, push), `compLive:${comp.uuid}`),
  );
  const iterator = iterable[Symbol.asyncIterator]();
  try {
    yield { compLive: stamped(await loadStaffSnapshot(comp.id)) };
    for (let result = await iterator.next(); !result.done; result = await iterator.next()) {
      // A host removed from the comp mid-stream stops seeing names at the next event.
      if (!(await isGymCompsEnabled()) || !(await resolveCompRole(comp, viewerId))) {
        yield { compLive: null };
        return;
      }
      yield { compLive: stamped(result.value) };
    }
  } finally {
    await iterator.return?.(undefined);
  }
});

export const compLiveQueries = { boardComp, boardUpcomingComp };

export const compLiveSubscriptions = {
  boardComp: { subscribe: boardCompSubscription },
  compLive: { subscribe: compLiveSubscription },
};
