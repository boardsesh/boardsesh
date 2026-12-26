import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { captureBackendEvent } from '../services/analytics/posthog';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { acceptRules } from '../services/hosted-beta/rules';
import { climbVideoReviewWorld, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { viewer } from './helpers/climb-video-world';

vi.mock('../services/analytics/posthog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/analytics/posthog')>()),
  captureBackendEvent: vi.fn(),
}));
const capture = vi.mocked(captureBackendEvent);

let world: ClimbVideoReviewWorld;
const climber = () => viewer(world.people.owner);
const makeInput = () => ({ ...world.on, id: randomUUID(), angle: 40, isMirror: false, bytes: 4, muted: false });
const post = (input: ReturnType<typeof makeInput>) => climbVideoMutations.postClimbVideo(null, { input }, climber());
/** What was counted since the last time, with everything that went along. */
function counted() {
  const calls = capture.mock.calls.map(([name, options]) => [name, options?.properties ?? {}]);
  capture.mockClear();
  return calls;
}

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  await acceptRules(world.people.owner, CLIMB_VIDEO_RULES_VERSION);
  capture.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('counts a posted video once, and once more when it is live', async () => {
  const input = makeInput();
  await Promise.all([post(input), post(input)]);
  await post(input);
  expect(counted()).toEqual([['Climb Video Posted', {}]]);
  await expect(post({ ...makeInput(), climbUuid: randomUUID() })).rejects.toThrow();
  world.worker.land(input.id, 1);
  await post(input);
  world.worker.ready(input.id);
  await Promise.all([runHostedBetaCleanup(), post(input)]);
  await runHostedBetaCleanup();
  expect(counted()).toEqual([['Climb Video Live', {}]]);
});

it('counts a failure with its reason, and nothing for one that is deleted', async () => {
  const onNewClimb = async () => ({ ...makeInput(), ...(await world.addClimb()) });
  const [unreadable, late, unwanted] = [await onNewClimb(), await onNewClimb(), await onNewClimb()];
  for (const input of [unreadable, late, unwanted]) {
    await post(input);
  }
  counted();
  world.worker.fail(unreadable.id, 'unreadable');
  await runHostedBetaCleanup();
  await runHostedBetaCleanup();
  expect(counted()).toEqual([['Climb Video Failed', { reason: 'UNREADABLE' }]]);
  await db
    .update(videos)
    .set({ cleanupAfter: new Date(0) })
    .where(eq(videos.id, late.id));
  await runHostedBetaCleanup();
  expect(counted()).toEqual([['Climb Video Failed', { reason: 'EXPIRED' }]]);
  await climbVideoMutations.deleteClimbVideo(null, { id: unwanted.id }, climber());
  await runHostedBetaCleanup();
  expect(counted()).toEqual([]);
});

it('leaves the clips of the pilot out', async () => {
  const id = await world.addVideo({ postedAt: null, status: 'PROCESSING', cleanupAfter: new Date(0) });
  world.worker.ready(id);
  await runHostedBetaCleanup();
  expect(await world.row(id)).toMatchObject({ status: 'READY' });
  expect(counted()).toEqual([]);
});

it('counts every report, and a take-down once however often it is looked at', async () => {
  const { stranger, member } = world.people;
  const id = await world.addVideo();
  await world.report(id, 'NOT_THEIRS', viewer(stranger));
  await world.report(id, 'NOT_THEIRS', viewer(stranger));
  await world.report(id, 'ABUSE', viewer(member));
  expect(counted()).toEqual([
    ['Climb Video Reported', { reason: 'NOT_THEIRS', hidVideo: false }],
    ['Climb Video Reported', { reason: 'ABUSE', hidVideo: true }],
  ]);
  await world.decide(id, 'TAKE_DOWN');
  expect(counted()).toEqual([['Climb Video Taken Down', { reason: 'ABUSE' }]]);
  await world.appeal(id);
  await world.decide(id, 'TAKE_DOWN');
  expect(counted()).toEqual([]);

  const other = await world.addVideo();
  await world.report(other, 'ABUSE', viewer(member));
  counted();
  await world.decide(other, 'LEAVE_UP');
  expect(counted()).toEqual([]);
});

it('counts a video that its wall no longer wants', async () => {
  const onWall = await world.addClimb(world.onWall);
  const id = await world.addVideo({}, onWall);
  await world.takeOffWall(id);
  await world.takeOffWall(id);
  expect(counted()).toEqual([['Climb Video Taken Down', { reason: 'WALL_OWNER' }]]);
});
