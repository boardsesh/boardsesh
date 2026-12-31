import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { PublicClimbRelatedContentInput } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { publicClimbRelatedContentDependencies } from '../graphql/resolvers/climbs/public-climb-related-content';
import { countVideosForNewAccounts } from '../services/hosted-beta/public-count';
import { watchingSwitch } from '../services/hosted-beta/switches';
import { PublicClimbRelatedContentService } from '../services/public-climb-related-content';
import { climbVideoWorld, signedOut, switchVideosOn, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';
import { fakeFlagRollout, posthogOrigin } from './helpers/fake-flag-rollout';

type On = { boardName: string; climbUuid: string };
let world: ClimbVideoWorld;
let on: On;

const counted = (target: On = on) => countVideosForNewAccounts(target.boardName, target.climbUuid);

beforeEach(async () => {
  world = await climbVideoWorld();
  on = await world.addClimb();
  switchVideosOn();
  watchingSwitch.resetForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the number of videos www shows to somebody who is signed out', () => {
  it('counts what somebody signed out may watch, at every angle, as the lists show them', async () => {
    await world.addVideo(on, { angle: 40 });
    await world.addVideo(on, { angle: 25 });
    await world.addVideo(await world.addClimb());
    await expect(counted()).resolves.toBe(2);
    // The same two as the list for somebody who is signed out.
    await expect(climbVideoQueries.climbVideos(null, on, signedOut())).resolves.toHaveLength(2);
    await expect(climbVideoQueries.climbVideos(null, on, viewer(world.people.stranger))).resolves.toHaveLength(2);
  });

  it('leaves out every video somebody signed out may not watch', async () => {
    const { setter, follower } = world.people;
    const now = new Date();
    await world.addVideo(on);
    await db.insert(schema.userProfiles).values({ userId: setter, isPrivate: true });
    await world.addVideo(on, { userId: setter });
    const forFollowers = await world.addVideo(on);
    await db
      .insert(schema.contentPrivacy)
      .values({ entityType: 'beta', entityId: forFollowers, ownerId: world.people.owner, audience: 'followers' });
    await world.addVideo(on, { hiddenAt: now });
    await world.addVideo(on, { hiddenAt: now, takenDownAt: now, hiddenReason: 'ABUSE' });
    await world.addVideo(on, { status: 'PROCESSING', generation: null });
    await world.addVideo(on, { status: 'FAILED', failureReason: 'TOO_LONG' });
    await world.addVideo(on, { postedAt: null });
    await world.addVideo(on, { userId: null });
    // Whoever reported one still counts it for everybody else.
    const reported = await world.addVideo(on);
    await db.insert(schema.climbVideoReports).values({ videoId: reported, reporterId: follower, reason: 'ABUSE' });
    await expect(counted()).resolves.toBe(2);
  });

  it('is 0 on a climb that is unlisted, hidden or a draft, and on a spray wall', async () => {
    for (const change of [{ isListed: false }, { isHidden: true }, { isDraft: true }]) {
      const climb = await world.addClimb(change);
      await world.addVideo(climb);
      await expect(counted(climb)).resolves.toBe(0);
    }
    // Even a wall that anybody may see: www never shows a spray wall.
    await db
      .update(schema.resourcePrivacy)
      .set({ audience: 'public' })
      .where(eq(schema.resourcePrivacy.resourceId, world.wall));
    const onWall = await world.addClimb(world.onWall);
    await world.addVideo(onWall);
    await expect(counted(onWall)).resolves.toBe(0);
  });

  it('is 0 without a key for the links, or with video hosting off', async () => {
    await world.addVideo(on);
    await expect(counted()).resolves.toBe(1);
    vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', '');
    await expect(counted()).resolves.toBe(0);
    switchVideosOn();
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(counted()).resolves.toBe(0);
  });

  it('is 0 until watching is on for everyone, and asks PostHog about nobody in particular', async () => {
    const posthog = fakeFlagRollout();
    vi.stubGlobal('fetch', posthog.fetch);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', posthogOrigin);
    await world.addVideo(on);
    posthog.flags['climb-video-watching'] = { percentage: 99.99, testers: [world.people.stranger] };
    await expect(counted()).resolves.toBe(0);
    posthog.flags['climb-video-watching'] = { percentage: 100 };
    watchingSwitch.resetForTests();
    await expect(counted()).resolves.toBe(1);
    expect(posthog.asked.every((id) => id.startsWith('system:'))).toBe(true);
  });

  it('is unknown while PostHog does not answer, and 0 while the flag does not exist', async () => {
    const posthog = fakeFlagRollout();
    vi.stubGlobal('fetch', posthog.fetch);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', posthogOrigin);
    await world.addVideo(on);
    await expect(counted()).resolves.toBe(0);
    posthog.fetch.mockRejectedValue(new Error('unreachable'));
    watchingSwitch.resetForTests();
    await expect(counted()).resolves.toBeNull();
  });
});

describe('publicClimbRelatedContent', () => {
  const read = (input: PublicClimbRelatedContentInput) =>
    new PublicClimbRelatedContentService({
      ...publicClimbRelatedContentDependencies,
      readCache: async () => null,
      writeCache: async () => {},
      buildSnapshot: async () => ({ similar: [], nearby: [], nearbyGrade: null }),
    }).read(input);
  const input = (): PublicClimbRelatedContentInput => ({
    boardType: on.boardName,
    layoutId: 1,
    sizeId: 10,
    setIds: [1],
    angle: 40,
    climbUuid: on.climbUuid,
  });

  it('says how many videos there are on the climb, and never sends a link', async () => {
    await world.addVideo(on);
    const response = await read(input());
    expect(response).toMatchObject({ hostedVideoStatus: 'loaded', hostedVideoCount: 1 });
    expect(JSON.stringify(response)).not.toContain('video.example');
  });

  it('says 0 while watching is switched off', async () => {
    await world.addVideo(on);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching=false');
    await expect(read(input())).resolves.toMatchObject({ hostedVideoStatus: 'loaded', hostedVideoCount: 0 });
  });

  it('says nothing while PostHog does not answer about watching, so www does not keep 0', async () => {
    await world.addVideo(on);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unreachable')));
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', posthogOrigin);
    await expect(read(input())).resolves.toMatchObject({ hostedVideoStatus: 'unavailable', hostedVideoCount: 0 });
  });
});
