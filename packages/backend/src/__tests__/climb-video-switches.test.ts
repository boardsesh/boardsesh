import { randomUUID } from 'node:crypto';
import type { GraphQLError } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { acceptRules } from '../services/hosted-beta/rules';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { signedOut, videoOrigin, viewer } from './helpers/climb-video-world';

let world: ClimbVideoReviewWorld;

const climber = () => viewer(world.people.owner);
const other = () => viewer(world.people.stranger);
const posting = (value: string | undefined) => vi.stubEnv('HOSTED_BETA_POSTING_ENABLED', value);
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
  await Promise.all([climber(), other()].map(({ userId }) => acceptRules(userId, CLIMB_VIDEO_RULES_VERSION)));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('with videos on', () => {
  it('lets everybody watch, and everybody with an account post', async () => {
    const id = await world.addVideo();
    await expect(access(climber())).resolves.toEqual(everything);
    await expect(access(other())).resolves.toEqual(everything);
    await expect(access(signedOut())).resolves.toEqual({ canPost: false, canWatch: true });
    // A claimed id counts for nothing without a session.
    await expect(access({ ...climber(), isAuthenticated: false })).resolves.toEqual({ canPost: false, canWatch: true });
    await expect(tryAll(other(), id)).resolves.toEqual({ ...seen, post: 'works' });
    await expect(tryAll(signedOut(), id)).resolves.toEqual({ ...seen, post: signIn });
  });

  it('has nothing left to ask PostHog, or of its flags from the pilot', async () => {
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', 'https://posthog.example');
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting=false,climb-video-watching=false');
    const askWorker = vi.spyOn(world.worker, 'fetch');
    vi.stubGlobal('fetch', askWorker);
    const id = await world.addVideo();
    await expect(tryAll(climber(), id)).resolves.toEqual({ ...seen, post: 'works' });
    expect(askWorker.mock.calls.length).toBeGreaterThan(0);
    for (const [url] of askWorker.mock.calls) {
      expect(String(url).startsWith(videoOrigin)).toBe(true);
    }
  });
});

describe('what each switch turns off', () => {
  it('HOSTED_BETA_POSTING_ENABLED: every new video, and going on with one that is under way', async () => {
    const id = await world.addVideo();
    const input = await newInput();
    const post = () => climbVideoMutations.postClimbVideo(null, { input }, climber());
    await expect(post()).resolves.toMatchObject({ state: 'UPLOADING' });
    posting('false');
    await expect(access(climber())).resolves.toEqual({ canPost: false, canWatch: true });
    await expect(tryAll(climber(), id)).resolves.toEqual({ ...seen, post: unavailable });
    await expect(tryAll(signedOut(), id)).resolves.toEqual({ ...seen, post: signIn });
    await expect(post()).rejects.toMatchObject(refusedWith(unavailable));
    await expect(world.row(input.id)).resolves.toMatchObject({ status: 'UPLOADING' });
    // The same post goes on once it is back.
    posting(undefined);
    await expect(post()).resolves.toMatchObject({ id: input.id, state: 'UPLOADING' });
  });

  it('posting is on without the setting, and off for anything in it but true', async () => {
    for (const value of [undefined, 'true']) {
      posting(value);
      await expect(access(climber())).resolves.toEqual(everything);
    }
    for (const value of ['', 'false', 'FALSE', '0', 'off', 'no', 'True']) {
      posting(value);
      await expect(access(climber())).resolves.toEqual({ canPost: false, canWatch: true });
    }
  });

  it.each([
    ['HOSTED_BETA_ENABLED', undefined],
    ['HOSTED_BETA_ENABLED', ''],
    ['HOSTED_BETA_ENABLED', '1'],
    ['HOSTED_BETA_ENABLED', 'false'],
    ['HOSTED_BETA_WORKER_URL', ''],
    ['HOSTED_BETA_SERVICE_TOKEN', ''],
  ])('%s as %j: everything, for everybody', async (name, value) => {
    const id = await world.addVideo();
    vi.stubEnv(name, value);
    posting('true');
    for (const ctx of [climber(), other(), signedOut()]) {
      await expect(access(ctx)).resolves.toEqual(nothing);
    }
    await expect(tryAll(climber(), id)).resolves.toEqual({ ...unseen, post: unavailable });
    await expect(tryAll(signedOut(), id)).resolves.toEqual({ ...unseen, post: signIn });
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
  posting('false');
  await expect(world.report(reported, 'ABUSE', other())).resolves.toBe(true);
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
});
