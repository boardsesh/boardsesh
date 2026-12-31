import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { privacyMutations } from '../graphql/resolvers/privacy';
import * as webRevalidate from '../lib/web-revalidate';
import { refreshClimbPages, settleClimbPageRefreshes } from '../services/hosted-beta/climb-pages';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { countVideosForNewAccounts } from '../services/hosted-beta/public-count';
import { acceptRules } from '../services/hosted-beta/rules';
import { watchingSwitch } from '../services/hosted-beta/switches';
import { setContentPrivacy } from '../services/privacy';
import { countWaiting, untilWaiting } from './helpers/climber-report-world';
import { posthogOrigin } from './helpers/fake-flag-rollout';
import { climbVideoReviewWorld, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { viewer } from './helpers/climb-video-world';

let world: ClimbVideoReviewWorld;
/** What www would count for the climb at the moment it is told to refresh its page, per call. */
let seen: Array<number | null>;
const owner = () => viewer(world.people.owner);
const counted = () => countVideosForNewAccounts(world.on.boardName, world.on.climbUuid);
/** The counts www would have read for the climb of the videos, once every refresh is done. */
async function refreshedWith() {
  await settleClimbPageRefreshes();
  return seen;
}

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  watchingSwitch.resetForTests();
  seen = [];
  // A spy, not vi.mock: the services that call it are loaded before a mock here would be.
  vi.spyOn(webRevalidate, 'notifyClimbRevalidated').mockImplementation(async (climbUuid) => {
    if (climbUuid === world.on.climbUuid) {
      seen.push(await counted());
    }
  });
});

afterEach(async () => {
  await settleClimbPageRefreshes();
  watchingSwitch.resetForTests();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the page of a climb on www', () => {
  it('is refreshed when a posted video is ready to watch, and counts it', async () => {
    await acceptRules(world.people.owner, CLIMB_VIDEO_RULES_VERSION);
    const input = { ...world.on, id: randomUUID(), angle: 40, isMirror: false, bytes: 4, muted: false };
    const post = () => climbVideoMutations.postClimbVideo(null, { input }, owner());
    await post();
    world.worker.land(input.id, 1);
    await post();
    await expect(refreshedWith()).resolves.toEqual([]);
    world.worker.ready(input.id);
    await runHostedBetaCleanup();
    await expect(refreshedWith()).resolves.toEqual([1]);
  });

  it('is refreshed when its climber deletes a video, without it', async () => {
    const id = await world.addVideo();
    await expect(climbVideoMutations.deleteClimbVideo(null, { id }, owner())).resolves.toBe(true);
    await expect(refreshedWith()).resolves.toEqual([0]);
  });

  it('is refreshed when a report hides a video, and when an admin decides', async () => {
    const id = await world.addVideo();
    await world.report(id, 'NOT_THE_CLIMB', viewer(world.people.stranger));
    await expect(refreshedWith()).resolves.toEqual([]);
    await world.reportByAnybody(id, 'ABUSE');
    await expect(refreshedWith()).resolves.toEqual([0]);
    await world.decide(id, 'LEAVE_UP', 'ABUSE');
    await expect(refreshedWith()).resolves.toEqual([0, 1]);
  });

  it('is refreshed when a video gets a new audience, with what it is now', async () => {
    vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
    const id = await world.addVideo();
    const setAudience = (audience: string) =>
      privacyMutations.setContentAudience(
        null,
        { input: { entityType: 'beta', entityId: id, audience, privacyRevision: 0 } },
        owner(),
      );
    await expect(setAudience('only_me')).resolves.toBe(true);
    await expect(refreshedWith()).resolves.toEqual([0]);
    await expect(setAudience('public')).resolves.toBe(true);
    await expect(refreshedWith()).resolves.toEqual([0, 1]);
  });

  it('waits for the commit of a writer that keeps its transaction open, then refreshes once', async () => {
    const tickUuid = randomUUID();
    const id = await world.addVideo({ tickUuid });
    let commit = () => {};
    const committing = new Promise<void>((resolve) => {
      commit = resolve;
    });
    const writing = db.transaction(async (tx) => {
      // The video and its log: the same climb, one wait and one refresh.
      await setContentPrivacy(tx, world.people.owner, 'beta', id, 'only_me', 0);
      await setContentPrivacy(tx, world.people.owner, 'tick', tickUuid, 'only_me', 0);
      await committing;
    });
    await untilWaiting(1);
    expect(seen).toEqual([]);
    commit();
    await writing;
    await expect(settleClimbPageRefreshes()).resolves.toBe(1);
    expect(seen).toEqual([0]);
  });

  it('waits for nothing on a log without a video', async () => {
    await db.transaction(async (tx) => {
      await setContentPrivacy(tx, world.people.owner, 'tick', randomUUID(), 'only_me', 0);
      await expect(countWaiting()).resolves.toBe(0);
      await expect(settleClimbPageRefreshes()).resolves.toBe(0);
    });
    expect(seen).toEqual([]);
  });

  it('is left alone while watching is not on for everyone', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching=false');
    const id = await world.addVideo();
    await climbVideoMutations.deleteClimbVideo(null, { id }, owner());
    await refreshClimbPages([world.on]);
    await expect(refreshedWith()).resolves.toEqual([]);
    expect(webRevalidate.notifyClimbRevalidated).not.toHaveBeenCalled();
  });

  it('is refreshed for a first video while PostHog does not answer about watching', async () => {
    // The edge may hold a page with no videos for 30 days; skipping this purge would keep it there.
    await world.addVideo();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unreachable')));
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', posthogOrigin);
    await refreshClimbPages([world.on]);
    await settleClimbPageRefreshes();
    expect(webRevalidate.notifyClimbRevalidated).toHaveBeenCalledWith(world.on.climbUuid);
  });

  it('is never asked for on a spray wall, which has no page, and once for a climb named twice', async () => {
    await refreshClimbPages([{ boardName: 'spray', climbUuid: world.on.climbUuid }]);
    expect(webRevalidate.notifyClimbRevalidated).not.toHaveBeenCalled();
    await refreshClimbPages([world.on, world.on]);
    expect(seen).toHaveLength(1);
  });
});
