import { and, eq, isNotNull, isNull, lte, not, or, sql } from 'drizzle-orm';
import { hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { logger } from '../../utils/logger';
import { setHidden } from './worker';
import { workThrough } from './work-through';

const KEEP_TAKEN_DOWN_MS = 30 * 24 * 60 * 60 * 1000;
const TELL_LIMIT = 100;
/** Each call holds a database connection while the Worker answers. */
const TELL_AT_ONCE = 4;
const HIDDEN_LOCK = 0x48494445;

type Removal = Pick<ClimbVideo, 'removedReason' | 'removedUntil' | 'appeal'>;
type RemovalRow = Pick<
  HostedBetaRow,
  'hiddenAt' | 'hiddenReason' | 'takenDownAt' | 'appealedAt' | 'appealClosedAt' | 'awaitingSince'
>;

function appealState({ hiddenReason, appealedAt, appealClosedAt }: RemovalRow): Removal['appeal'] {
  if (hiddenReason === 'WALL_OWNER') {
    // Their wall, so there is nothing for us to look at.
    return null;
  }
  if (!appealedAt) {
    return 'AVAILABLE';
  }
  return appealClosedAt ? 'DECLINED' : 'WAITING';
}

/** Why nobody else sees this video. For its climber and for admins, never for anybody else. */
export function describeRemoval(video: RemovalRow): Removal {
  const { hiddenAt, hiddenReason, takenDownAt, awaitingSince } = video;
  // One that waits for a friend's yes is on nobody else's screen, so only that friend can have reported it.
  if (!hiddenAt || awaitingSince) {
    return { removedReason: null, removedUntil: null, appeal: null };
  }
  if (!takenDownAt) {
    // Nothing about the report. A climber alone in the frame with one friend could
    // tell from the reason who made it.
    return { removedReason: 'CHECKING', removedUntil: null, appeal: null };
  }
  const appeal = appealState(video);
  return {
    removedReason: hiddenReason ?? 'OTHER',
    removedUntil: appeal === 'WAITING' ? null : new Date(takenDownAt.getTime() + KEEP_TAKEN_DOWN_MS).toISOString(),
    appeal,
  };
}

/**
 * Lets go of videos that were taken down 30 days ago, and the sweep deletes them
 * with everything else that has no owner. One statement, so an appeal that comes in
 * at the same moment is either seen here or finds no video.
 */
export async function releaseTakenDownVideos(now: Date) {
  await db
    .update(videos)
    .set({ userId: null })
    .where(
      and(
        isNotNull(videos.userId),
        lte(videos.takenDownAt, new Date(now.getTime() - KEEP_TAKEN_DOWN_MS)),
        or(isNull(videos.appealedAt), isNotNull(videos.appealClosedAt)),
      ),
    );
}

/** The part of an update that hides a video. The Worker does not know yet. */
export const hide = ({ hiddenAt }: RemovalRow, now: Date) =>
  hiddenAt ? {} : { hiddenAt: now, workerConfirmed: false };

/** The part of an update that puts a video back, as if nothing had happened to it. */
export const bringBack = ({ hiddenAt }: RemovalRow) => ({
  hiddenAt: null,
  hiddenReason: null,
  takenDownAt: null,
  appealedAt: null,
  appealNote: null,
  appealClosedAt: null,
  ...(hiddenAt && { workerConfirmed: false }),
});

/**
 * Makes the Worker agree with the row about whether a video is hidden. The backend
 * itself gives no new links from the moment the row changes. This ends the ones that
 * are out, or lets them work again.
 *
 * One call at a time per video, and each reads the row only once it is its turn.
 * Otherwise a slow `hide` could reach the Worker after the `show` that undid it.
 */
export async function tellWorker(id: string) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${HIDDEN_LOCK}, hashtext(${id}))`);
    const [untold] = await tx
      .select({ hiddenAt: videos.hiddenAt })
      .from(videos)
      .where(and(eq(videos.id, id), not(videos.workerConfirmed)));
    if (untold) {
      const isHidden = untold.hiddenAt !== null;
      await setHidden(id, isHidden);
      // When it changed during the call, the answer is about something else by now.
      const isStillSo = isHidden ? isNotNull(videos.hiddenAt) : isNull(videos.hiddenAt);
      await tx
        .update(videos)
        .set({ workerConfirmed: true })
        .where(and(eq(videos.id, id), isStillSo));
    }
  });
}

/** The same, for right after a change. When the Worker is out of reach, the sweep tells it later. */
export async function tellWorkerNow(id: string) {
  await tellWorker(id).catch(() => {
    logger.warn('[HostedBeta] Worker not told yet whether a video is hidden', { videoId: id });
  });
}

export async function tellWorkerWhatIsHidden() {
  const untold = await db
    .select({ id: videos.id })
    .from(videos)
    // A video without an owner is about to be deleted there.
    .where(and(not(videos.workerConfirmed), isNotNull(videos.userId)))
    .orderBy(sql`random()`)
    .limit(TELL_LIMIT);
  const failures = await workThrough(untold, ({ id }) => tellWorker(id), TELL_AT_ONCE);
  if (failures > 0) {
    logger.warn('[HostedBeta] Could not tell the Worker about every hidden video', { failures });
  }
}
