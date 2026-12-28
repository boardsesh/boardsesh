import { randomUUID } from 'node:crypto';
import type { GraphQLError } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { acceptRules } from '../services/hosted-beta/rules';
import { isWatchingOpenForNewAccounts, postingSwitch, watchingSwitch } from '../services/hosted-beta/switches';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { fakeFlagRollout, placeInRollout, posthogOrigin } from './helpers/fake-flag-rollout';

const POSTING = 'climb-video-posting';
const WATCHING = 'climb-video-watching';
const MINUTE = 60_000;
let world: ClimbVideoReviewWorld;
let posthog = fakeFlagRollout();

const climber = () => viewer(world.people.owner);
const tester = () => viewer(world.people.member);
const access = async (ctx: ConnectionContext) => {
  const { canPost, canWatch } = await climbVideoQueries.climbVideoAccess(null, {}, ctx);
  return { canPost, canWatch };
};
const nothing = { canPost: false, canWatch: false };
const everything = { canPost: true, canWatch: true };

const outcome = (call: Promise<unknown>) =>
  call.then(
    () => 'works',
    ({ extensions, message }: GraphQLError) => extensions?.code ?? message,
  );

/** A new video, on a climb that has none yet. */
const newInput = async () => {
  const file = { id: randomUUID(), angle: 40, isMirror: false, bytes: 4, muted: false };
  return { ...(await world.addClimb()), ...file };
};

/** Everything a phone can ask for, one by one. */
async function tryAll(ctx: ConnectionContext, videoId: string) {
  const input = await newInput();
  const onClimb = await climbVideoQueries.climbVideos(null, world.on, ctx);
  const onProfile = await climbVideoQueries.userVideos(null, { userId: world.people.owner }, ctx);
  return {
    onClimb: onClimb.some(({ id }) => id === videoId),
    onProfile: onProfile.some(({ id }) => id === videoId),
    single: (await climbVideoQueries.climbVideo(null, { id: videoId }, ctx)) !== null,
    link: await outcome(world.playback(videoId, ctx)),
    batch: (await climbVideoQueries.climbVideoPlaybacks(null, { ids: [videoId] }, ctx)).length > 0,
    post: await outcome(climbVideoMutations.postClimbVideo(null, { input }, ctx)),
  };
}
const unavailable = 'CLIMB_VIDEO_UNAVAILABLE';
const seen = { onClimb: true, onProfile: true, single: true, link: 'works', batch: true };
const unseen = { onClimb: false, onProfile: false, single: false, link: unavailable, batch: false };
const signIn = 'Authentication required to perform this operation';

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  posthog = fakeFlagRollout();
  const { fetch: askWorker } = world.worker;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: { body: string }) =>
      String(url).startsWith(posthogOrigin) ? posthog.fetch(url, init) : askWorker(url, init),
    ),
  );
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
  vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
  vi.stubEnv('POSTHOG_HOST', posthogOrigin);
  postingSwitch.resetForTests();
  watchingSwitch.resetForTests();
  await Promise.all([climber(), tester()].map(({ userId }) => acceptRules(userId, CLIMB_VIDEO_RULES_VERSION)));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('who a switch lets in', () => {
  it('lets in nobody for a flag that is missing or off', async () => {
    for (const ctx of [signedOut(), climber(), tester()]) {
      await expect(access(ctx)).resolves.toEqual(nothing);
    }
    // Nobody can be named in a flag that PostHog does not have, so it is not asked about each.
    expect(new Set(posthog.asked).size).toBe(2);
    Object.assign(posthog.flags, { [POSTING]: {}, [WATCHING]: {} });
    postingSwitch.resetForTests();
    watchingSwitch.resetForTests();
    for (const ctx of [signedOut(), climber(), tester()]) {
      await expect(access(ctx)).resolves.toEqual(nothing);
    }
  });

  it('lets in the testers it names and nobody else', async () => {
    const testers = [world.people.member];
    Object.assign(posthog.flags, { [POSTING]: { testers }, [WATCHING]: { testers } });
    await expect(access(tester())).resolves.toEqual(everything);
    await expect(access(climber())).resolves.toEqual(nothing);
    await expect(access(signedOut())).resolves.toEqual(nothing);
    // A claimed id counts for nothing without a session.
    await expect(access({ ...tester(), isAuthenticated: false })).resolves.toEqual(nothing);
  });

  it('is only on for everyone at 100%, and even then signed-out people watch nothing', async () => {
    Object.assign(posthog.flags, { [POSTING]: { percentage: 99.99 }, [WATCHING]: { percentage: 99.99 } });
    await expect(access(signedOut())).resolves.toEqual(nothing);
    // Not every new account would get in, so www says nothing about videos yet.
    await expect(isWatchingOpenForNewAccounts()).resolves.toBe(false);
    const { member } = world.people;
    await expect(access(tester())).resolves.toEqual({
      canPost: placeInRollout(POSTING, member) <= 99.99,
      canWatch: placeInRollout(WATCHING, member) <= 99.99,
    });
    Object.assign(posthog.flags, { [POSTING]: { percentage: 100 }, [WATCHING]: { percentage: 100 } });
    postingSwitch.resetForTests();
    watchingSwitch.resetForTests();
    await expect(access(signedOut())).resolves.toEqual(nothing);
    await expect(isWatchingOpenForNewAccounts()).resolves.toBe(true);
    await expect(access(climber())).resolves.toEqual(everything);
    await expect(access(tester())).resolves.toEqual(everything);
    // One answer for all of them, not a question for each.
    expect(posthog.asked.slice(-2).sort()).toEqual([
      expect.stringContaining('system:climb-video-posting'),
      expect.stringContaining('system:climb-video-watching'),
    ]);
  });

  it('lets in nobody while PostHog is down, answers nonsense or has no key', async () => {
    Object.assign(posthog.flags, { [POSTING]: { percentage: 100 }, [WATCHING]: { percentage: 100 } });
    const reset = () => [postingSwitch, watchingSwitch].forEach((videoSwitch) => videoSwitch.resetForTests());
    const answers: (() => Promise<Response>)[] = [
      () => Promise.reject(new Error('unreachable')),
      async () => new Response(null, { status: 503 }),
      async () => new Response('{'),
      async () => Response.json({ flags: {}, errorsWhileComputingFlags: true }),
      async () => Response.json({ flags: {}, quotaLimited: ['feature_flags'] }),
    ];
    for (const answer of answers) {
      reset();
      posthog.fetch.mockImplementation(answer);
      await expect(access(signedOut())).resolves.toEqual(nothing);
      await expect(access(climber())).resolves.toEqual(nothing);
    }
    // The first question is answered and the one about this account is not.
    reset();
    posthog.fetch.mockImplementation(async (_url, init) =>
      init.body.includes('system:')
        ? Response.json({ flags: { [POSTING]: { enabled: false }, [WATCHING]: { enabled: false } } })
        : new Response(null, { status: 503 }),
    );
    await expect(access(climber())).resolves.toEqual(nothing);
    reset();
    vi.stubEnv('POSTHOG_PROJECT_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    await expect(access(climber())).resolves.toEqual(nothing);
  });
});

describe('what each switch turns off', () => {
  it('watching: both lists and every new link, also for the climber who posted', async () => {
    const id = await world.addVideo();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', `${POSTING},${WATCHING}=false`);
    await expect(tryAll(climber(), id)).resolves.toEqual({ ...unseen, post: 'works' });
    await expect(tryAll(tester(), id)).resolves.toEqual({ ...unseen, post: 'works' });
    await expect(tryAll(signedOut(), id)).resolves.toEqual({ ...unseen, post: signIn });
  });

  it('posting: every new video, and going on with one that is under way', async () => {
    const id = await world.addVideo();
    const input = await newInput();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', `${POSTING},${WATCHING}`);
    await climbVideoMutations.postClimbVideo(null, { input }, climber());
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', `${POSTING}=false,${WATCHING}`);
    await expect(tryAll(climber(), id)).resolves.toEqual({ ...seen, post: unavailable });
    await expect(tryAll(signedOut(), id)).resolves.toEqual({ ...unseen, post: signIn });
    const again = climbVideoMutations.postClimbVideo(null, { input }, climber());
    await expect(again).rejects.toMatchObject(refusedWith(unavailable));
  });

  it('takes the override before PostHog, and HOSTED_BETA_ENABLED before both', async () => {
    const id = await world.addVideo();
    Object.assign(posthog.flags, { [POSTING]: { percentage: 100 }, [WATCHING]: { percentage: 100 } });
    await expect(access(climber())).resolves.toEqual(everything);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', `${POSTING}=false,${WATCHING}=false`);
    await expect(access(climber())).resolves.toEqual(nothing);

    vi.stubEnv('FEATURE_FLAG_OVERRIDES', `${POSTING},${WATCHING}`);
    posthog.asked.length = 0;
    for (const [name, off] of [
      ['HOSTED_BETA_ENABLED', 'false'],
      ['HOSTED_BETA_ENABLED', ''],
      ['HOSTED_BETA_WORKER_URL', ''],
    ]) {
      const before = process.env[name];
      vi.stubEnv(name, off);
      for (const ctx of [climber(), signedOut()]) {
        await expect(access(ctx)).resolves.toEqual(nothing);
        await expect(tryAll(ctx, id)).resolves.toMatchObject(unseen);
      }
      vi.stubEnv(name, before);
    }
    await expect(access(climber())).resolves.toEqual(everything);
    expect(posthog.asked).toEqual([]);
  });
});

describe('turning a switch off', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() }));
  const wait = (time: number) => vi.setSystemTime(Date.now() + time);

  it('is there within a minute, for everyone and for a tester', async () => {
    const testers = [world.people.member];
    Object.assign(posthog.flags, { [POSTING]: { testers }, [WATCHING]: { percentage: 100 } });
    await expect(access(tester())).resolves.toEqual(everything);
    Object.assign(posthog.flags, { [POSTING]: { testers: [] }, [WATCHING]: { percentage: 0 } });
    wait(MINUTE - 1);
    await expect(access(tester())).resolves.toEqual(everything);
    wait(1);
    await expect(access(tester())).resolves.toEqual(nothing);
    await expect(access(signedOut())).resolves.toEqual(nothing);
  });

  it('ends by itself when PostHog stays away for two minutes', async () => {
    posthog.flags[WATCHING] = { percentage: 100 };
    await expect(access(climber())).resolves.toMatchObject({ canWatch: true });
    posthog.fetch.mockImplementation(async () => new Response(null, { status: 503 }));
    wait(MINUTE);
    await expect(access(climber())).resolves.toMatchObject({ canWatch: true });
    await expect(isWatchingOpenForNewAccounts()).resolves.toBe(true);
    wait(MINUTE);
    await expect(access(climber())).resolves.toMatchObject({ canWatch: false });
    await expect(isWatchingOpenForNewAccounts()).resolves.toBe(false);
  });
});

it('keeps deleting, reporting, deciding and the sweep going with everything off', async () => {
  const { people, worker } = world;
  const onWall = await world.addClimb(world.onWall);
  await world.letOnWall([people.owner]);
  const [reported, shared, taken, unwanted] = [
    await world.addVideo(),
    await world.addVideo({}, onWall),
    await world.addVideo(),
    await world.addVideo(),
  ];
  vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', `${POSTING}=false,${WATCHING}=false`);
  await expect(world.report(reported, 'ABUSE', tester())).resolves.toBe(true);
  await expect(world.takeOffWall(shared)).resolves.toBe(true);
  await world.reportByAnybody(taken, 'NOT_THEIRS');
  await expect(world.decide(taken, 'TAKE_DOWN')).resolves.toBe(true);
  await expect(world.appeal(taken)).resolves.toBe(true);
  await expect(climbVideoMutations.deleteClimbVideo(null, { id: unwanted }, climber())).resolves.toBe(true);
  expect(await world.row(unwanted)).toBeUndefined();
  expect(worker.jobs.get(unwanted)?.status).toBe('deleted');
  // Also one whose post can still be on its way.
  const onItsWay = randomUUID();
  await expect(climbVideoMutations.deleteClimbVideo(null, { id: onItsWay }, climber())).resolves.toBe(true);
  expect(worker.jobs.get(onItsWay)?.status).toBe('deleted');

  const underWay = await world.addVideo({ status: 'PROCESSING', generation: null, width: null, height: null });
  await runHostedBetaCleanup();
  expect(await world.row(underWay)).toMatchObject({ status: 'READY' });
  expect(posthog.asked).toEqual([]);
});
