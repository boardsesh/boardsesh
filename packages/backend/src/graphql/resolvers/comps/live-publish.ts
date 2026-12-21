import { eq } from 'drizzle-orm';
import type { CompLiveSnapshot } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompRow } from '@boardsesh/db/schema';
import { db, deferDatabaseEffect } from '../../../db/client';
import { publishBoardComp, publishCompStaff } from '../../../pubsub/comp-live-channel';
import { logger } from '../../../utils/logger';
import { bustBoardUpcomingComp, findBoardComp } from './live-board';
import { loadCompLiveData, loadCompLiveDataById, type CompLiveData } from './live-data';
import { buildCompLiveSnapshot } from './live-snapshot';
import { isPubliclyVisibleComp } from './public-view';

/**
 * After every comp write commits: drop the board's cached upcoming comp, then
 * publish the staff snapshot of the comp and the public snapshot of whatever
 * comp the board now shows (which may be another comp, or none). One read of
 * the comp serves both, and the staff snapshot is what the mutation returns.
 */

/** The public snapshot a board shows now, reusing `data` when it is that comp. */
export async function boardSnapshotFor(
  boardId: number,
  known: CompLiveData | null = null,
  now: Date = new Date(),
): Promise<CompLiveSnapshot | null> {
  const shown = await findBoardComp(boardId, now);
  if (!shown || !isPubliclyVisibleComp(shown)) {
    return null;
  }
  const data = known && known.comp.id === shown.id ? known : await loadCompLiveData(shown);
  return buildCompLiveSnapshot(data, 'public', now);
}

async function boardUuidOf(comp: Pick<CompRow, 'boardId'>): Promise<string | null> {
  const [board] = await db
    .select({ uuid: dbSchema.userBoards.uuid })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, comp.boardId))
    .limit(1);
  return board?.uuid ?? null;
}

async function publishNow(compId: number): Promise<CompLiveSnapshot | null> {
  const data = await loadCompLiveDataById(compId);
  if (!data) {
    return null;
  }
  const staffSnapshot = buildCompLiveSnapshot(data, 'staff');
  publishCompStaff(data.comp.uuid, staffSnapshot);
  const boardUuid = await boardUuidOf(data.comp);
  if (boardUuid) {
    await bustBoardUpcomingComp(boardUuid);
    publishBoardComp(boardUuid, await boardSnapshotFor(data.comp.boardId, data));
  }
  return staffSnapshot;
}

/**
 * Publish after the commit. Returns the staff snapshot, or null when the comp
 * is gone. A failure is logged and never fails the write that already landed.
 */
export async function notifyCompChanged(compId: number): Promise<CompLiveSnapshot | null> {
  let staffSnapshot: CompLiveSnapshot | null = null;
  try {
    // Inside a delegated transaction the publish waits for its commit.
    await deferDatabaseEffect(async () => {
      staffSnapshot = await publishNow(compId);
    });
  } catch (error) {
    logger.warn('[CompLive] Publishing a comp snapshot failed', {
      compId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return staffSnapshot;
}

/** The staff snapshot without publishing, for a refused move or an empty batch. */
export async function loadStaffSnapshot(compId: number): Promise<CompLiveSnapshot> {
  const data = await loadCompLiveDataById(compId);
  if (!data) {
    throw new Error(`Comp ${compId} is missing`);
  }
  return buildCompLiveSnapshot(data, 'staff');
}
