import { randomUUID } from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import type { SQL, SQLWrapper } from 'drizzle-orm';
import { QueryBuilder, unionAll } from 'drizzle-orm/pg-core';
import { climbVideoOnLogCondition, notAuroraTwinDuplicate } from '@boardsesh/db/queries';
import {
  boardseshTicks as ticks,
  contentPrivacy,
  hostedBetaVideos as videos,
  syncDeletions,
  type HostedBetaRow,
} from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import { logger } from '../../utils/logger';
import { refreshClimbPages } from './climb-pages';
import { workThrough } from './work-through';

/**
 * Which log a video is on, and who may watch it once it is on none. A video on a log has
 * the audience of the log (`climbVideoAudienceCondition`), so to put it on one or to take
 * it off can open it to more people. Only its climber does that. Whatever the server does
 * by itself keeps a video as closed as it was, or closes it further.
 *
 * Everything here takes the log first and then the video, as whoever deletes a log does.
 */

const queryBuilder = new QueryBuilder();
const REFIT_FOR_MS = 30 * 24 * 60 * 60 * 1000;
/** How many videos the sweep looks at each minute, on either side of a random id. */
const STRETCH = 500;
const MOST_REFITS = 50;

/**
 * How open an audience is. `byDefault` is what the climber's account says, and nobody chose
 * more. `everyone` is a private account that opened this one thing.
 */
const OPENNESS = { onlyMe: 0, followers: 1, byDefault: 2, everyone: 3 } as const;

const openness = (entityType: 'tick' | 'beta', entityId: SQLWrapper, ownerId: SQLWrapper) => sql<number>`COALESCE((
  SELECT CASE chosen.audience WHEN 'only_me' THEN ${OPENNESS.onlyMe}::int WHEN 'followers' THEN ${OPENNESS.followers}::int
    ELSE CASE WHEN account.is_private AND chosen.public_consent_revision = account.privacy_revision
      THEN ${OPENNESS.everyone}::int ELSE ${OPENNESS.byDefault}::int END END
  FROM content_privacy chosen LEFT JOIN user_profiles account ON account.user_id = chosen.owner_id
  WHERE chosen.entity_type = ${entityType} AND chosen.entity_id = ${entityId} AND chosen.owner_id = ${ownerId}
), ${OPENNESS.byDefault}::int)`;

async function howOpen(tx: DbTransaction, entityType: 'tick' | 'beta', entityId: string, ownerId: string) {
  const [{ found }] = await tx.execute<{ found: number }>(
    sql`SELECT ${openness(entityType, sql`${entityId}::text`, sql`${ownerId}::text`)} AS found`,
  );
  return found;
}

type Clip = Pick<HostedBetaRow, 'boardName' | 'climbUuid' | 'angle' | 'isMirror'>;
type Wanted = { atMost: number; uuid?: string; skipLocked?: true };

/**
 * Every uuid of a climb. One that was merged can have been merged again, which happens on
 * the MoonBoard, so this goes on in both directions until there is nothing new. A list, so
 * a query for logs can use their index.
 */
export const climbNames = (boardName: SQLWrapper, climbUuid: SQLWrapper) => sql`ARRAY(
  WITH RECURSIVE same_climb(uuid) AS (
    SELECT ${climbUuid}
    UNION
    SELECT other.uuid FROM same_climb CROSS JOIN LATERAL (
      SELECT kept.canonical_uuid AS uuid FROM board_climb_aliases kept
        WHERE kept.board_type = ${boardName} AND kept.alias_uuid = same_climb.uuid
      UNION ALL SELECT merged.alias_uuid FROM board_climb_aliases merged
        WHERE merged.board_type = ${boardName} AND merged.canonical_uuid = same_climb.uuid
    ) other
  ) SELECT uuid FROM same_climb)`;

/** The logs of the climb in the video. */
const isOfClimb = ({ boardName, climbUuid }: Clip) =>
  and(
    eq(ticks.boardType, boardName),
    sql`${ticks.climbUuid} = ANY(${climbNames(sql`${boardName}::text`, sql`${climbUuid}::text`)})`,
  )!;

/**
 * The log of this climber that a video fits best, held until the transaction ends. The
 * same climb, and no more open than `atMost`.
 * First those at the same angle and the same way round, then sends, then the newest.
 */
async function findFittingLog(tx: DbTransaction, clip: Clip, userId: string, { atMost, uuid, skipLocked }: Wanted) {
  const { angle, isMirror } = clip;
  const isFilmed = and(eq(ticks.angle, angle), eq(sql`COALESCE(${ticks.isMirror}, false)`, isMirror))!;
  const [log] = await tx
    .select({ uuid: ticks.uuid })
    .from(ticks)
    .where(
      and(
        eq(ticks.userId, userId),
        isOfClimb(clip),
        uuid === undefined ? undefined : eq(ticks.uuid, uuid),
        // The logbook shows one of the two, so a video on the other would be nowhere.
        notAuroraTwinDuplicate(),
        lte(openness('tick', ticks.uuid, ticks.userId), atMost),
      ),
    )
    .orderBy(desc(isFilmed), desc(ne(ticks.status, 'attempt')), desc(ticks.climbedAt), desc(ticks.id))
    .limit(1)
    .for('key share', skipLocked ? { skipLocked } : undefined);
  // Whoever changes who a log is for holds it, and doesn't change the row itself. So only
  // now is it sure. Then the video goes without, and the sweep looks again.
  if (!log || (atMost < OPENNESS.everyone && (await howOpen(tx, 'tick', log.uuid, userId)) > atMost)) {
    return null;
  }
  return log.uuid;
}

const ownAudienceOf = (videoId: string) =>
  and(eq(contentPrivacy.entityType, 'beta'), eq(contentPrivacy.entityId, videoId));

/** What a video says itself about who it is for. It has no say while it is on a log. */
export const forgetOwnAudience = (tx: DbTransaction, videoId: string) =>
  tx.delete(contentPrivacy).where(ownAudienceOf(videoId));

type OnLog = { id: string; userId: string; tickUuid: string };

/** The video is about to leave this log, which can be gone. It keeps the audience that the log had. */
async function keepLogAudience(tx: DbTransaction, { id, userId, tickUuid }: OnLog) {
  const [chosen] = await tx
    .select({ audience: contentPrivacy.audience, publicConsentRevision: contentPrivacy.publicConsentRevision })
    .from(contentPrivacy)
    .where(
      and(
        eq(contentPrivacy.entityType, 'tick'),
        eq(contentPrivacy.entityId, tickUuid),
        eq(contentPrivacy.ownerId, userId),
      ),
    );
  await forgetOwnAudience(tx, id);
  if (chosen) {
    await tx.insert(contentPrivacy).values({ entityType: 'beta', entityId: id, ownerId: userId, ...chosen });
  }
}

/** Puts it on a log that `findFittingLog` holds. False when `isTheVideo` finds none. */
async function putOnLog(tx: DbTransaction, videoId: string, isTheVideo: SQL | undefined, tickUuid: string) {
  const changed = await tx.update(videos).set({ tickUuid }).where(isTheVideo).returning({ id: videos.id });
  if (changed.length === 0) {
    return false;
  }
  await forgetOwnAudience(tx, videoId);
  return true;
}

/**
 * The log for a video that is posted now. `named` is the one that the phone said. It can be
 * on its way here still, and then the video names it already and waits, closed, until it is
 * here. One that this video can't be on says nothing except how open the video may be, so
 * an audience that somebody chose never gets lost.
 *
 * `ownAudience` is for `closeVideo`, once the row is there.
 */
export async function logForNewVideo(
  tx: DbTransaction,
  clip: Clip & { id: string },
  userId: string,
  named: string | null | undefined,
): Promise<{ tickUuid: string | null; ownAudience?: 'only_me' | 'followers' }> {
  let atMost: number = OPENNESS.byDefault;
  if (named) {
    const [own] = await tx
      .select({ uuid: ticks.uuid })
      .from(ticks)
      .where(and(eq(ticks.uuid, named), eq(ticks.userId, userId)))
      .for('key share');
    if (own && (await findFittingLog(tx, clip, userId, { atMost: OPENNESS.everyone, uuid: named }))) {
      return { tickUuid: named };
    }
    const [any] = await tx.select({ uuid: ticks.uuid }).from(ticks).where(eq(ticks.uuid, named));
    if (!any) {
      return { tickUuid: named };
    }
    // Who may read the log of somebody else is not for this climber to know.
    atMost = own ? Math.min(atMost, await howOpen(tx, 'tick', named, userId)) : OPENNESS.onlyMe;
  }
  const tickUuid = await findFittingLog(tx, clip, userId, { atMost });
  if (tickUuid !== null || atMost === OPENNESS.byDefault) {
    return { tickUuid };
  }
  return { tickUuid, ownAudience: atMost === OPENNESS.onlyMe ? 'only_me' : 'followers' };
}

/** For a new video on no log, whose climber named a log that was closed to some people. */
export const closeVideo = (tx: DbTransaction, id: string, ownerId: string, audience: 'only_me' | 'followers') =>
  tx.insert(contentPrivacy).values({ entityType: 'beta', entityId: id, ownerId, audience });

/**
 * The climber puts their video on this log, and it gets the audience of it. False when it
 * is no log of theirs on the climb of the video, and while the video waits for a friend's yes:
 * then it is for a log of the friend.
 */
export async function moveToLog(video: HostedBetaRow, userId: string, tickUuid: string): Promise<boolean> {
  const isMoved = await db.transaction(async (tx) => {
    const log = await findFittingLog(tx, video, userId, { atMost: OPENNESS.everyone, uuid: tickUuid });
    return (
      log !== null &&
      putOnLog(tx, video.id, and(eq(videos.id, video.id), eq(videos.userId, userId), isNull(videos.awaitingSince)), log)
    );
  });
  if (isMoved) {
    void refreshClimbPages([video]);
  }
  return isMoved;
}

/**
 * Lets go of the videos on logs that are about to be deleted, which the caller holds. They
 * stay up, no more open than they were, and the sweep looks for another log. With
 * `isWithVideos` they go too: without an owner nobody finds them any more, and the caller
 * tells the Worker once this is committed (`purgeDetachedVideo`). Gives back the ids of those.
 *
 * Somebody else's video that names one of these logs was never on it, and stays closed.
 */
export async function detachVideos(tx: DbTransaction, tickUuids: string[], isWithVideos: boolean): Promise<string[]> {
  const onLogs = await tx
    .select({ id: videos.id, userId: ticks.userId, tickUuid: ticks.uuid })
    .from(videos)
    .innerJoin(ticks, climbVideoOnLogCondition())
    .where(inArray(videos.tickUuid, tickUuids))
    .orderBy(asc(videos.id))
    .for('update', { of: videos });
  const ids = onLogs.map(({ id }) => id);
  if (ids.length === 0) {
    return [];
  }
  if (isWithVideos) {
    await tx.update(videos).set({ userId: null, tickUuid: null }).where(inArray(videos.id, ids));
    return ids;
  }
  for (const video of onLogs) {
    await keepLogAudience(tx, video);
  }
  await tx.update(videos).set({ tickUuid: null }).where(inArray(videos.id, ids));
  return [];
}

/**
 * Takes the videos that name this log from their climber, who deleted a log that never got
 * here, and them with it. Gives back their ids, as `detachVideos` does.
 */
export async function detachVideosNaming(tickUuid: string, userId: string): Promise<string[]> {
  const detached = await db
    .update(videos)
    .set({ userId: null, tickUuid: null })
    .where(and(eq(videos.tickUuid, tickUuid), eq(videos.userId, userId)))
    .returning({ id: videos.id });
  return detached.map(({ id }) => id);
}

const itsLog = queryBuilder.select({ uuid: ticks.uuid }).from(ticks).where(climbVideoOnLogCondition());
const goneLog = queryBuilder
  .select({ recordId: syncDeletions.recordId })
  .from(syncDeletions)
  .where(
    and(
      eq(syncDeletions.tableName, 'boardsesh_ticks'),
      eq(syncDeletions.recordId, videos.tickUuid),
      eq(syncDeletions.userId, videos.userId),
    ),
  );
const choiceForGoneLog = queryBuilder
  .select({ entityId: contentPrivacy.entityId })
  .from(contentPrivacy)
  .where(
    and(
      eq(contentPrivacy.entityType, 'tick'),
      eq(contentPrivacy.entityId, videos.tickUuid),
      eq(contentPrivacy.ownerId, videos.userId),
    ),
  );
/** The log came after the video, and is of another climb. */
const strayLog = queryBuilder
  .select({ uuid: ticks.uuid })
  .from(ticks)
  .where(
    and(
      climbVideoOnLogCondition(),
      or(
        ne(ticks.boardType, videos.boardName),
        and(
          ne(ticks.climbUuid, videos.climbUuid),
          sql`${ticks.climbUuid} <> ALL(${climbNames(videos.boardName, videos.climbUuid)})`,
        ),
      ),
    ),
  );
/** Good enough to leave out the many videos that have no log to go on. `findFittingLog` decides. */
const hasSomeLog = sql`EXISTS (SELECT 1 FROM boardsesh_ticks some_log
  WHERE some_log.user_id = ${videos.userId} AND some_log.board_type = ${videos.boardName}
    AND some_log.climb_uuid = ANY(${climbNames(videos.boardName, videos.climbUuid)}))`;

/**
 * Videos that the server should find a log for, out of a stretch of the table around
 * `from`. So a minute costs the same however many videos there are, and each has its turn.
 *
 * A log that never came is not among them. Nobody knows who it was for, so its video
 * stays with its climber alone, and is right by itself on the day that the log comes.
 */
function findVideosToRefit(from: string, now: Date) {
  const idsFrom = (isOnThisSide: SQL, order: SQL) =>
    db.select({ id: videos.id }).from(videos).where(isOnThisSide).orderBy(order).limit(STRETCH);
  return db
    .select()
    .from(videos)
    .where(
      and(
        // One list, not two with an OR: for that Postgres reads the whole table.
        inArray(
          videos.id,
          unionAll(idsFrom(gte(videos.id, from), asc(videos.id)), idsFrom(lt(videos.id, from), desc(videos.id))),
        ),
        isNotNull(videos.postedAt),
        isNotNull(videos.userId),
        // A friend is on it, so it goes on no log of whoever filmed it.
        isNull(videos.awaitingSince),
        or(
          and(isNull(videos.tickUuid), gt(videos.postedAt, new Date(now.getTime() - REFIT_FOR_MS)), hasSomeLog),
          and(isNotNull(videos.tickUuid), notExists(itsLog), or(exists(goneLog), exists(choiceForGoneLog))),
          exists(strayLog),
        ),
      ),
    )
    .orderBy(sql`random()`)
    .limit(MOST_REFITS);
}

/** Another log for a video whose log is gone or of another climb, or the first one for a video without. */
async function refitVideo({ id, userId, tickUuid, ...clip }: HostedBetaRow) {
  if (!userId) {
    return;
  }
  const audienceNow = (tx: DbTransaction) => howOpen(tx, tickUuid ? 'tick' : 'beta', tickUuid ?? id, userId);
  const isMoved = await db.transaction(async (tx) => {
    // Never wait here. A log that somebody is changing can do without until the next minute.
    const [stray] = tickUuid
      ? await tx
          .select({ uuid: ticks.uuid })
          .from(ticks)
          .where(and(eq(ticks.uuid, tickUuid), eq(ticks.userId, userId), not(isOfClimb(clip))))
          .for('key share', { skipLocked: true })
      : [];
    const atMost = await audienceNow(tx);
    const log = await findFittingLog(tx, clip, userId, { atMost, skipLocked: true });
    const isUnchanged = and(
      eq(videos.id, id),
      eq(videos.userId, userId),
      isNull(videos.awaitingSince),
      tickUuid ? eq(videos.tickUuid, tickUuid) : isNull(videos.tickUuid),
      stray ? undefined : notExists(itsLog),
    );
    const [held] = await tx.select({ id: videos.id }).from(videos).where(isUnchanged).for('update');
    // The climber can have chosen while this looked for a log.
    if (!held || (await audienceNow(tx)) !== atMost) {
      return false;
    }
    if (log) {
      return putOnLog(tx, id, eq(videos.id, id), log);
    }
    if (tickUuid) {
      await keepLogAudience(tx, { id, userId, tickUuid });
      await tx.update(videos).set({ tickUuid: null }).where(eq(videos.id, id));
      return true;
    }
    return false;
  });
  if (isMoved) {
    void refreshClimbPages([clip]);
  }
}

/**
 * For videos that were posted before their log was here, or without naming one, and for
 * those whose log went another way than through `deleteTick`, as when a sync takes it
 * back. And for those whose log came later and is of another climb. A video whose log is
 * right is never touched, so it can't go back and forth.
 *
 * It never throws: the rest of the cleanup job has take-downs and deletions to do.
 */
export async function refitVideos(now = new Date(), from: string = randomUUID()) {
  try {
    const failures = await workThrough(await findVideosToRefit(from, now), refitVideo);
    if (failures > 0) {
      logger.warn('[HostedBeta] Could not find a log for every video', { failures });
    }
  } catch (error) {
    logger.error('[HostedBeta] Could not look for videos without a log:', error);
  }
}
