import { and, asc, count, desc, eq, gte, lte } from 'drizzle-orm';
import type { BoardUpcomingComp } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { redisClientManager } from '../../../redis/client';
import { canAccessResourceWithoutLink } from '../../../services/privacy';
import { logger } from '../../../utils/logger';
import { resolveCanonicalGym, viewerCanSeeGym } from '../social/gyms';
import { loadCompGymUuid } from './view-common';

/**
 * Which comp a board shows, who may see it, and the cached "comp coming up"
 * read (docs/product/gym-comps.md, "Live snapshot").
 *
 * A board shows, in this order:
 * 1. its live comp (one per board: starting a category refuses a second);
 * 2. else a scheduled comp starting within 24 hours, or whose start slipped by
 *    up to 12 hours, soonest first;
 * 3. else a comp that finished within the last 12 hours, so the podium stays up.
 * Drafts and cancelled comps never show.
 */

const HOUR_MS = 60 * 60 * 1000;
export const BOARD_COMP_LOOKAHEAD_MS = 24 * HOUR_MS;
export const BOARD_COMP_SLIPPED_START_MS = 12 * HOUR_MS;
export const BOARD_COMP_FINISHED_SHOWN_MS = 12 * HOUR_MS;
export const BOARD_UPCOMING_COMP_LOOKAHEAD_MS = 7 * 24 * HOUR_MS;
export const BOARD_UPCOMING_COMP_CACHE_TTL_SECONDS = 5 * 60;
const UPCOMING_CACHE_PREFIX = 'boardsesh:board-upcoming-comp:v1:';

export type BoardRef = { id: number; uuid: string };

export async function findBoardByUuid(boardUuid: string): Promise<BoardRef | null> {
  const [board] = await db
    .select({ id: dbSchema.userBoards.id, uuid: dbSchema.userBoards.uuid })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.uuid, boardUuid))
    .limit(1);
  return board ?? null;
}

async function liveCompOnBoard(boardId: number): Promise<CompRow | null> {
  const [comp] = await db
    .select()
    .from(dbSchema.comps)
    .where(and(eq(dbSchema.comps.boardId, boardId), eq(dbSchema.comps.status, 'live')))
    .orderBy(asc(dbSchema.comps.id))
    .limit(1);
  return comp ?? null;
}

async function scheduledCompOnBoard(boardId: number, now: Date, lookaheadMs: number): Promise<CompRow | null> {
  const [comp] = await db
    .select()
    .from(dbSchema.comps)
    .where(
      and(
        eq(dbSchema.comps.boardId, boardId),
        eq(dbSchema.comps.status, 'scheduled'),
        gte(dbSchema.comps.startsAt, new Date(now.getTime() - BOARD_COMP_SLIPPED_START_MS)),
        lte(dbSchema.comps.startsAt, new Date(now.getTime() + lookaheadMs)),
      ),
    )
    .orderBy(asc(dbSchema.comps.startsAt), asc(dbSchema.comps.id))
    .limit(1);
  return comp ?? null;
}

/** The comp a board shows now, or null. */
export async function findBoardComp(boardId: number, now: Date = new Date()): Promise<CompRow | null> {
  const live = await liveCompOnBoard(boardId);
  if (live) {
    return live;
  }
  const scheduled = await scheduledCompOnBoard(boardId, now, BOARD_COMP_LOOKAHEAD_MS);
  if (scheduled) {
    return scheduled;
  }
  const [finished] = await db
    .select()
    .from(dbSchema.comps)
    .where(
      and(
        eq(dbSchema.comps.boardId, boardId),
        eq(dbSchema.comps.status, 'finished'),
        gte(dbSchema.comps.updatedAt, new Date(now.getTime() - BOARD_COMP_FINISHED_SHOWN_MS)),
      ),
    )
    .orderBy(desc(dbSchema.comps.updatedAt), desc(dbSchema.comps.id))
    .limit(1);
  return finished ?? null;
}

/**
 * The reading every public comp read applies, the same as `comp(compUuid)`:
 * the viewer can see the comp's gym (the survivor after a merge) and can read
 * the board without a link.
 */
export async function viewerMayReadCompAt(gymId: number, boardUuid: string, viewerId: string | null): Promise<boolean> {
  const [gym] = await db.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, gymId)).limit(1);
  const canonicalGym = gym ? await resolveCanonicalGym(gym) : null;
  if (!canonicalGym || !(await viewerCanSeeGym(canonicalGym, viewerId))) {
    return false;
  }
  return canAccessResourceWithoutLink('board', boardUuid, viewerId);
}

/** What the cache holds per board: the comp's gym id (for the access check) and the answer. */
type CachedUpcoming = { gymId: number; upcoming: BoardUpcomingComp } | null;

function upcomingCacheKey(boardUuid: string): string {
  return `${UPCOMING_CACHE_PREFIX}${boardUuid}`;
}

async function computeUpcoming(board: BoardRef, now: Date): Promise<CachedUpcoming> {
  const comp =
    (await liveCompOnBoard(board.id)) ?? (await scheduledCompOnBoard(board.id, now, BOARD_UPCOMING_COMP_LOOKAHEAD_MS));
  if (!comp) {
    return null;
  }
  const [[{ categoryCount }], gymUuid] = await Promise.all([
    db
      .select({ categoryCount: count() })
      .from(dbSchema.compCategories)
      .where(eq(dbSchema.compCategories.compId, comp.id)),
    loadCompGymUuid(db, comp),
  ]);
  return {
    gymId: comp.gymId,
    upcoming: {
      uuid: comp.uuid,
      gymUuid,
      boardUuid: board.uuid,
      name: comp.name,
      startsAt: comp.startsAt ? comp.startsAt.toISOString() : null,
      status: comp.status,
      registrationUrl: comp.registrationUrl,
      categoryCount,
    },
  };
}

/** The board's live or next comp, from Redis when it was read in the last 5 minutes. */
export async function loadBoardUpcomingComp(board: BoardRef, now: Date = new Date()): Promise<CachedUpcoming> {
  const key = upcomingCacheKey(board.uuid);
  if (redisClientManager.isRedisConnected()) {
    try {
      const cached = await redisClientManager.getClients().publisher.get(key);
      if (cached) {
        return JSON.parse(cached) as CachedUpcoming;
      }
    } catch (error) {
      logger.warn('[CompLive] Upcoming comp cache read failed', { error: String(error) });
    }
  }
  const fresh = await computeUpcoming(board, now);
  if (redisClientManager.isRedisConnected()) {
    try {
      await redisClientManager
        .getClients()
        .publisher.set(key, JSON.stringify(fresh), 'EX', BOARD_UPCOMING_COMP_CACHE_TTL_SECONDS);
    } catch (error) {
      logger.warn('[CompLive] Upcoming comp cache write failed', { error: String(error) });
    }
  }
  return fresh;
}

/** Drop a board's cached upcoming comp after a comp write. Never throws. */
export async function bustBoardUpcomingComp(boardUuid: string): Promise<void> {
  if (!redisClientManager.isRedisConnected()) {
    return;
  }
  try {
    await redisClientManager.getClients().publisher.del(upcomingCacheKey(boardUuid));
  } catch (error) {
    logger.warn('[CompLive] Upcoming comp cache bust failed', { error: String(error) });
  }
}
