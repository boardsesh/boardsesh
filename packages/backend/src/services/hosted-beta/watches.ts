import { and, eq, inArray, isNotNull, lt, ne, not, sql, type SQLWrapper } from 'drizzle-orm';
import { CONSENT_VERSION, isAnalyticsGranted, WATCH_DETAIL_COPY_VERSION } from '@boardsesh/consent';
import { climbVideoWatchableCondition } from '@boardsesh/db/queries';
import {
  climbVideoWatches as watches,
  climbVideoWatchSettings as settings,
  hostedBetaVideos as videos,
  userAnalyticsConsentEvents as answers,
  users,
} from '@boardsesh/db/schema';
import { db, type Database } from '../../db/client';
import type { DbTransaction } from '../../db/after-commit';
import { readLatestConsent, toAnalyticsConsent } from '../analytics/account-consent';
import { lockAccounts } from '../lock-accounts';
import { mergeWatches, type Look, type SentWatch } from './merge-watches';

const ONE_DAY = 24 * 60 * 60 * 1000;
/** A video they last watched this long ago counts as one they haven't watched. */
const KEEP_WATCHES_MS = 180 * ONE_DAY;
const WATCHES_LOCK = 0x57544348;

/**
 * This viewer watched the video with this id. Their list is read once, not for every video.
 * Never when signed out, and never with their history off. Switching that off clears the
 * rows too, so that check is for the ones that are left all the same.
 */
export function isWatchedBy(viewerId: string | null, videoId: SQLWrapper) {
  if (viewerId === null) {
    return sql<boolean>`false`;
  }
  const watched = db
    .select({ id: watches.videoId })
    .from(watches)
    .leftJoin(settings, eq(settings.userId, watches.userId))
    .where(and(eq(watches.userId, viewerId), sql`${settings.keepsHistory} IS NOT FALSE`));
  return inArray(sql`${videoId}`, watched);
}

/**
 * One at a time per climber: saving, clearing, the switch and a "No thanks" to
 * analytics. A phone that is sending can then never put back what was just cleared.
 */
async function lockWatches(tx: DbTransaction, userId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${WATCHES_LOCK}, hashtext(${userId}))`);
  // Before any row that goes with the account, in the order in which deleting it takes them.
  await lockAccounts(tx, [userId]);
}

/** The switch, on while nobody touched it. Undefined when the account is gone. */
async function readHistory(tx: DbTransaction, userId: string) {
  const [history] = await tx
    .select({
      isOn: sql<boolean>`COALESCE(${settings.keepsHistory}, true)`,
      since: settings.since,
    })
    .from(users)
    .leftJoin(settings, eq(settings.userId, users.id))
    .where(eq(users.id, userId));
  return history;
}

/**
 * Since when we may keep how this climber watches: from their Allow, when it is their
 * newest answer and the text they agreed to named it. Null when we may not.
 */
async function detailAllowedSince(tx: DbTransaction | Database, userId: string): Promise<Date | null> {
  const latest = await readLatestConsent(tx, userId);
  if (!latest || !isAnalyticsGranted(toAnalyticsConsent(latest))) {
    return null;
  }
  // No number means the text from before it named this.
  return (latest.copyVersion ?? 0) >= WATCH_DETAIL_COPY_VERSION ? latest.decidedAt : null;
}

/**
 * When each look happened by our clock: as long ago as the phone says it was when it
 * sent it. Left out are looks from after they were sent, more than a day ahead of us (or
 * nothing they watch later would ever count as later) and too old to keep.
 */
function byOurClock(looks: SentWatch[], sentAt: Date, now: Date): Look[] {
  const ahead = sentAt.getTime() - now.getTime();
  const latest = Math.min(sentAt.getTime(), now.getTime() + ONE_DAY);
  const oldest = now.getTime() - KEEP_WATCHES_MS;
  return looks
    .filter(({ watchedAt }) => watchedAt.getTime() > oldest && watchedAt.getTime() <= latest)
    .map((look) => ({ ...look, happenedAt: new Date(look.watchedAt.getTime() - ahead) }));
}

/**
 * Remembers what this climber watched. Whatever they may not watch, their own videos
 * and ids that never were are left out without a word: saying so would tell which exist.
 *
 * `sentAt` is the phone's clock at the moment it sent them.
 */
export async function saveWatches(userId: string, sent: SentWatch[], sentAt: Date, now = new Date()): Promise<void> {
  const looks = byOurClock(sent, sentAt, now);
  if (looks.length === 0) {
    return;
  }
  await db.transaction(async (tx) => {
    await lockWatches(tx, userId);
    const history = await readHistory(tx, userId);
    if (!history?.isOn) {
      return;
    }
    const { since } = history;
    const kept = looks.filter(({ happenedAt }) => !since || happenedAt > since);
    const watchable = await tx
      .select({ id: videos.id, durationMs: videos.durationMs })
      .from(videos)
      .where(
        and(
          inArray(
            videos.id,
            kept.map(({ videoId }) => videoId),
          ),
          ne(videos.userId, userId),
          climbVideoWatchableCondition(userId),
        ),
      )
      .orderBy(videos.id)
      // So none of them can be deleted before this is saved.
      .for('key share');
    if (watchable.length === 0) {
      return;
    }
    const known = await tx
      .select()
      .from(watches)
      .where(
        and(
          eq(watches.userId, userId),
          inArray(
            watches.videoId,
            watchable.map(({ id }) => id),
          ),
        ),
      );
    const detailSince = await detailAllowedSince(tx, userId);
    const rows = watchable.map(({ id, durationMs }) => {
      const stored = known.find(({ videoId }) => videoId === id);
      const ofThisVideo = kept.filter(({ videoId }) => videoId === id);
      const watch = mergeWatches(stored, ofThisVideo, detailSince);
      const furthestMs = watch.furthestMs === null ? null : Math.min(watch.furthestMs, durationMs ?? watch.furthestMs);
      return { ...watch, furthestMs, userId, videoId: id };
    });
    await tx
      .insert(watches)
      .values(rows)
      .onConflictDoUpdate({
        target: [watches.userId, watches.videoId],
        set: {
          firstWatchedAt: sql`excluded.first_watched_at`,
          lastWatchedAt: sql`excluded.last_watched_at`,
          furthestMs: sql`excluded.furthest_ms`,
          watchedMs: sql`excluded.watched_ms`,
          replays: sql`excluded.replays`,
          slowedDown: sql`excluded.slowed_down`,
          openedClimb: sql`excluded.opened_climb`,
          putOnBoard: sql`excluded.put_on_board`,
        },
      });
  });
}

/** Whether we remember what this climber watches. On until they switch it off. */
export async function keepsWatchHistory(userId: string): Promise<boolean> {
  const [choice] = await db.select({ isOn: settings.keepsHistory }).from(settings).where(eq(settings.userId, userId));
  return choice?.isOn ?? true;
}

/** Whether we also keep how they watch, for Settings to say. */
export async function keepsWatchDetail(userId: string): Promise<boolean> {
  return (await keepsWatchHistory(userId)) && (await detailAllowedSince(db, userId)) !== null;
}

/**
 * Forgets everything they watched up to now. The time stays with the switch, for a phone
 * that sends later what it saw before.
 */
async function startOver(tx: DbTransaction, userId: string, keepsHistory: boolean) {
  const choice = { keepsHistory, since: new Date() };
  await tx
    .insert(settings)
    .values({ userId, ...choice })
    .onConflictDoUpdate({ target: settings.userId, set: choice });
  await tx.delete(watches).where(eq(watches.userId, userId));
}

/** Off also clears what is there. On starts from now, without what they watched while it was off. */
export function setWatchHistory(userId: string, isOn: boolean): Promise<void> {
  return db.transaction(async (tx) => {
    await lockWatches(tx, userId);
    const history = await readHistory(tx, userId);
    if (history && history.isOn !== isOn) {
      await startOver(tx, userId, isOn);
    }
  });
}

export function clearWatches(userId: string): Promise<void> {
  return db.transaction(async (tx) => {
    await lockWatches(tx, userId);
    const history = await readHistory(tx, userId);
    if (history) {
      await startOver(tx, userId, history.isOn);
    }
  });
}

const withoutDetail = {
  furthestMs: null,
  watchedMs: null,
  replays: null,
  slowedDown: null,
  openedClimb: null,
  putOnBoard: null,
};

/** For a "No thanks" to analytics. That they watched a video stays, how they watched it goes. */
export async function forgetHowTheyWatched(tx: DbTransaction, userId: string): Promise<void> {
  await lockWatches(tx, userId);
  await tx
    .update(watches)
    .set(withoutDetail)
    .where(and(eq(watches.userId, userId), isNotNull(watches.furthestMs)));
}

/**
 * Daily: how somebody watched, when their newest answer doesn't allow it. For a "No
 * thanks" that an older server wrote, or that could not clear it. The same rule as
 * `detailAllowedSince`.
 */
export async function clearDetailNotAllowed(database: Database = db): Promise<number> {
  const allowed = sql`EXISTS (
    SELECT 1 FROM (
      SELECT ${answers.analytics}, ${answers.version}, ${answers.copyVersion} FROM ${answers}
      WHERE ${answers.userId} = ${watches.userId}
      ORDER BY ${answers.decidedAt} DESC, ${answers.id} DESC LIMIT 1
    ) newest
    WHERE newest.analytics = 'granted' AND newest.version >= ${CONSENT_VERSION}
      AND newest.copy_version >= ${WATCH_DETAIL_COPY_VERSION}
  )`;
  const cleared = await database
    .update(watches)
    .set(withoutDetail)
    .where(and(isNotNull(watches.furthestMs), not(allowed)));
  return cleared.count ?? 0;
}

/** Daily, with the purge of `user_activity_days`. Reads the whole table: an index would cost every watch a write. */
export async function purgeOldWatches(now = new Date(), database: Database = db): Promise<number> {
  const deleted = await database
    .delete(watches)
    .where(lt(watches.lastWatchedAt, new Date(now.getTime() - KEEP_WATCHES_MS)));
  return deleted.count ?? 0;
}
