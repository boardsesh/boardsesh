import { and, asc, eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { ClimbVideoWatchInput } from '@boardsesh/shared-schema/generated';
import { CONSENT_VERSION, type AnalyticsConsentChoice } from '@boardsesh/consent';
import { db } from '../../db/client';
import { climbVideoMutations, climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { analyticsConsentMutations, analyticsConsentQueries } from '../../graphql/resolvers/users/analytics-consent';
import { climbVideoReviewWorld } from './climb-video-review-world';
import { viewer } from './climb-video-world';

const { climbVideoWatches: watches } = schema;

export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
/** Now, but really later than this. The database has a clock of its own. */
export async function momentAfter(earlier: Date | string = new Date()): Promise<Date> {
  while (Date.now() <= new Date(earlier).getTime() + 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  return new Date();
}
/** An Allow counts from here on when a test sets `WATCH_DETAIL_COPY_SINCE` to it. */
export const LONG_AGO = '2020-01-01T00:00:00.000Z';
export const noDetail = {
  furthestMs: null,
  watchedMs: null,
  replays: null,
  slowedDown: null,
  openedClimb: null,
  putOnBoard: null,
};
export const someDetail = {
  furthestMs: 5000,
  watchedMs: 8000,
  replays: 1,
  slowedDown: true,
  openedClimb: false,
  putOnBoard: true,
};

/** `climbVideoReviewWorld` where `stranger` watches, and `insider` is somebody else who does. */
export async function climbVideoWatchWorld() {
  const world = await climbVideoReviewWorld();
  const watcher = world.people.stranger;

  /** What phones send. `when` is the moment they watched it. */
  const look = (id: string, when: Date, how: Partial<ClimbVideoWatchInput> = {}): ClimbVideoWatchInput => ({
    id,
    watchedAt: when.toISOString(),
    ...how,
  });
  /** From a phone whose clock is this many milliseconds fast. */
  const send = (looks: unknown, userId = watcher, fast = 0): Promise<boolean> =>
    climbVideoMutations.saveClimbVideoWatches(
      null,
      { watches: looks, sentAt: new Date(Date.now() + fast).toISOString() },
      viewer(userId),
    );
  const kept = (userId = watcher) =>
    db.select().from(watches).where(eq(watches.userId, userId)).orderBy(asc(watches.lastWatchedAt));
  const keptOf = async (id: string, userId = watcher) =>
    (
      await db
        .select()
        .from(watches)
        .where(and(eq(watches.userId, userId), eq(watches.videoId, id)))
    )[0];

  const isOn = (userId = watcher) => climbVideoQueries.videoWatchHistory(null, {}, viewer(userId));
  const turn = (enabled: boolean, userId = watcher) =>
    climbVideoMutations.setVideoWatchHistory(null, { enabled }, viewer(userId));
  const clear = (userId = watcher) => climbVideoMutations.clearClimbVideoWatches(null, {}, viewer(userId));

  /** Their answer to analytics, given just now on a phone that knows the one before. */
  async function answer(analytics: AnalyticsConsentChoice, userId = watcher) {
    const before = await analyticsConsentQueries.myAnalyticsConsent(null, {}, viewer(userId));
    const basedOnDecidedAt = before?.decidedAt ?? null;
    const input = { analytics, version: CONSENT_VERSION, source: 'ios' as const, basedOnDecidedAt };
    return analyticsConsentMutations.setAnalyticsConsent(null, { input }, viewer(userId));
  }
  /** They allowed analytics long before they watched anything here. */
  const allowedLongAgo = (userId = watcher) =>
    db.insert(schema.userAnalyticsConsentEvents).values({
      userId,
      analytics: 'granted',
      version: CONSENT_VERSION,
      source: 'ios',
      decidedAt: ago(60 * 24 * 365),
    });

  return { ...world, watcher, look, send, kept, keptOf, isOn, turn, clear, answer, allowedLongAgo };
}

export type ClimbVideoWatchWorld = Awaited<ReturnType<typeof climbVideoWatchWorld>>;
