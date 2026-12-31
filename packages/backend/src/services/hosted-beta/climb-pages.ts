import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hostedBetaVideos as videos, users } from '@boardsesh/db/schema';
import { db, queueDatabaseEffect } from '../../db/client';
import { notifyClimbRevalidated } from '../../lib/web-revalidate';
import { logger } from '../../utils/logger';
import { watchingForEveryone } from './switches';
import { isVideoHostingOn } from './worker';

export type Climb = { boardName: string; climbUuid: string };
/** The writer's transaction, as `setContentPrivacy` has it. */
export type AudienceExecutor = Pick<typeof db, 'select'>;

/** The longest a refresh waits for a writer's commit. Then the page keeps its TTL. */
const COMMIT_WAIT = '5s';

const isVideoId = (entityId: string) => z.uuid().safeParse(entityId).success;
const running = new Set<Promise<void>>();
/** Per writer's transaction and owner: the climbs whose pages refresh once it has ended. */
const waitingByTransaction = new WeakMap<object, Map<string, Map<string, Climb>>>();

/**
 * www keeps a climb's page at its edge for 30 days while it shows no videos
 * (`countVideosForNewAccounts` is 0), and purges it only when the backend says so. Call this
 * after any write that can change that number for these climbs: a video that goes live, is
 * deleted, hidden, brought back or moved, or whose audience changes.
 *
 * Never awaited by a mutation and never throws: like every `notifyClimbRevalidated`, a missed
 * purge leaves a stale page, never a failed write. Inside a delegated transaction it waits for
 * the commit. Nothing is sent while watching is off for everyone, because the number is 0 then.
 * While PostHog doesn't answer it is sent anyway: a page kept with 0 while a first video went live
 * would otherwise hide it until its TTL. Spray walls have no public page.
 */
export function refreshClimbPages(climbs: readonly Climb[]): Promise<void> {
  if (queueDatabaseEffect(() => void track(refresh(climbs)))) {
    return Promise.resolve();
  }
  return track(refresh(climbs));
}

/**
 * The same after `setContentPrivacy` stored the audience of a log or of a climb video, called
 * inside the writer's transaction (`executor`). The videos it decides about are looked up on
 * that transaction, so a log without one (nearly all of them) costs one read on
 * `hosted_beta_videos_tick_idx` and nothing else.
 *
 * The writer can be a plain `db.transaction`, with no way to follow it to its end. It holds its
 * owner's row `FOR NO KEY UPDATE` until then, so one `FOR SHARE` read of that row, on another
 * connection, waits for the commit: at most `COMMIT_WAIT`, then no refresh. One wait per
 * transaction and owner, and one refresh per climb, however many logs of one send it changes.
 */
export async function refreshClimbPagesForAudience(
  executor: AudienceExecutor,
  ownerId: string,
  entityType: string,
  entityId: string,
): Promise<void> {
  const isVideo = entityType === 'beta' && isVideoId(entityId);
  if ((entityType !== 'tick' && !isVideo) || !isVideoHostingOn()) {
    return;
  }
  const found = await executor
    .select({ boardName: videos.boardName, climbUuid: videos.climbUuid })
    .from(videos)
    .where(isVideo ? eq(videos.id, entityId) : eq(videos.tickUuid, entityId));
  const climbs = found.filter(({ boardName }) => boardName !== 'spray');
  if (climbs.length === 0 || queueDatabaseEffect(() => void track(refresh(climbs)))) {
    return;
  }
  const byOwner = waitingByTransaction.get(executor) ?? new Map<string, Map<string, Climb>>();
  waitingByTransaction.set(executor, byOwner);
  const waiting = byOwner.get(ownerId);
  for (const climb of climbs) {
    waiting?.set(climb.climbUuid, climb);
  }
  if (!waiting) {
    const after = new Map(climbs.map((climb) => [climb.climbUuid, climb]));
    byOwner.set(ownerId, after);
    void track(refreshAfterCommit(ownerId, after));
  }
}

/** Tests: wait for every refresh started so far. Gives back how many there were. */
export async function settleClimbPageRefreshes(): Promise<number> {
  const started = [...running];
  await Promise.all(started);
  return started.length;
}

function track(work: Promise<void>): Promise<void> {
  running.add(work);
  void work.finally(() => running.delete(work));
  return work;
}

/** Off for everyone, said by PostHog or the config. No answer is not off: a purge too many costs one page render. */
async function isWatchingClosed(): Promise<boolean> {
  return (await watchingForEveryone()) === 'closed';
}

async function refreshAfterCommit(ownerId: string, climbs: Map<string, Climb>): Promise<void> {
  try {
    if (await isWatchingClosed()) {
      return;
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL lock_timeout = '${COMMIT_WAIT}'`));
      await tx.select({ id: users.id }).from(users).where(eq(users.id, ownerId)).for('share');
    });
  } catch (error) {
    logger.warn('[HostedBeta] Climb pages not refreshed: no commit to wait for in time', {
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  await refresh([...climbs.values()]);
}

async function refresh(climbs: readonly Climb[]): Promise<void> {
  try {
    if (await isWatchingClosed()) {
      return;
    }
    const uuids = new Set(climbs.flatMap(({ boardName, climbUuid }) => (boardName === 'spray' ? [] : [climbUuid])));
    await Promise.all([...uuids].map((climbUuid) => notifyClimbRevalidated(climbUuid)));
  } catch (error) {
    logger.warn('[HostedBeta] Climb pages not refreshed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
