import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { PostClimbVideoInput } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { hostedBetaMutations } from '../graphql/resolvers/beta-videos/hosted';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { acceptRules } from '../services/hosted-beta/rules';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { viewer } from './helpers/climb-video-world';

const taken = refusedWith('CLIMB_VIDEO_SLOT_TAKEN');
const uploading = { state: 'UPLOADING' };
let world: ClimbVideoReviewWorld;
let climber: ConnectionContext;

const makeInput = (change: Partial<PostClimbVideoInput> = {}): PostClimbVideoInput => {
  const file = { angle: 40, isMirror: false, bytes: 1, muted: false };
  return { ...world.on, id: randomUUID(), ...file, ...change };
};
const post = (input: PostClimbVideoInput, ctx = climber) => climbVideoMutations.postClimbVideo(null, { input }, ctx);
const remove = (id: string) => climbVideoMutations.deleteClimbVideo(null, { id }, climber);

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  const { owner, stranger } = world.people;
  climber = viewer(owner);
  await Promise.all([owner, stranger].map((userId) => acceptRules(userId, CLIMB_VIDEO_RULES_VERSION)));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('takes one of two that arrive at once, whatever the angle or the way round, until it is deleted', async () => {
  const inputs = [makeInput(), makeInput({ angle: 45, isMirror: true })];
  const outcomes = await Promise.allSettled(inputs.map((input) => post(input)));
  const winner = outcomes.findIndex(({ status }) => status === 'fulfilled');
  expect(winner).toBeGreaterThanOrEqual(0);
  const [first, second] = [inputs[winner], inputs[1 - winner]];
  expect(outcomes[1 - winner]).toMatchObject({ reason: taken });
  expect(await world.row(second.id)).toBeUndefined();
  // The phone goes on with the one that is there.
  await expect(post(first)).resolves.toMatchObject(uploading);
  await remove(first.id);
  await expect(post(second)).resolves.toMatchObject(uploading);
});

it('is about one climber and one climb', async () => {
  await post(makeInput());
  await expect(post(makeInput(), viewer(world.people.stranger))).resolves.toMatchObject(uploading);
  await expect(post(makeInput(await world.addClimb()))).resolves.toMatchObject(uploading);
});

it.each([
  ['is being prepared', { status: 'PROCESSING', generation: null }],
  ['can be watched', {}],
  ['was taken down', { hiddenAt: new Date() }],
] as const)('refuses another next to one that %s', async (_, change) => {
  await world.addVideo(change);
  await expect(post(makeInput())).rejects.toMatchObject(taken);
});

it('takes a new one after an upload that failed', async () => {
  const input = makeInput();
  await post(input);
  world.worker.fail(input.id, 'unreadable');
  await runHostedBetaCleanup();
  expect(await world.row(input.id)).toMatchObject({ status: 'FAILED' });
  await expect(post(makeInput())).resolves.toMatchObject(uploading);
});

it('leaves the videos there that a climb had before, and takes a new one once they are all gone', async () => {
  const before = [await world.addVideo(), await world.addVideo()];
  for (const id of before) {
    await expect(post(makeInput({ id }))).resolves.toMatchObject({ id, state: 'READY' });
    await expect(post(makeInput())).rejects.toMatchObject(taken);
    await remove(id);
  }
  expect(await db.select().from(videos).where(eq(videos.userId, world.people.owner))).toEqual([]);
  await expect(post(makeInput())).resolves.toMatchObject(uploading);
});

it('is not about the private clips of the pilot, which leave a post its room and take none from it', async () => {
  const { id: _id, muted: _muted, ...input } = makeInput();
  const begin = () => hostedBetaMutations.beginHostedBetaUpload(null, { input }, climber);
  vi.stubEnv('HOSTED_BETA_USER_IDS', world.people.owner);
  const { id } = await begin();
  await expect(post(makeInput())).resolves.toMatchObject(uploading);
  await hostedBetaMutations.deleteHostedBetaVideo(null, { id }, climber);
  await expect(begin()).resolves.toMatchObject({ id: expect.any(String) });
});
