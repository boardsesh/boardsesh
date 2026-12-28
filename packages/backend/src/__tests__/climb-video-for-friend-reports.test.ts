import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { blockUser, unblockUser } from '../services/user-blocks';
import { climbVideoFriendWorld, type ClimbVideoFriendWorld } from './helpers/climb-video-friend-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { viewer } from './helpers/climb-video-world';

const { users } = schema;
let world: ClimbVideoFriendWorld;
let filmer: string;
let friend: string;

beforeEach(async () => {
  world = await climbVideoFriendWorld();
  ({ filmer, friend } = world);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const isGone = async (id: string) => {
  expect(await world.row(id)).toBeUndefined();
  expect(world.worker.jobs.get(id)?.status).toBe('deleted');
};
/** What the friend reports hides it from everyone at once. */
async function reported() {
  const id = await world.filmed();
  await world.report(id, 'DID_NOT_AGREE', viewer(friend));
  return id;
}
const typesFor = async (userId: string) => (await world.noticesOf(userId)).map(({ type }) => type);

// Nobody but that friend can have reported it, so whatever says that there is a report says who made it.
describe('a report by the friend it waits for', () => {
  it('is nothing whoever filmed it hears of, and an admin sees all of it', async () => {
    const id = await reported();
    expect(await world.row(id)).toMatchObject({ hiddenAt: expect.any(Date), userId: filmer });
    await expect(world.noticesOf(filmer)).resolves.toEqual([]);
    await expect(climbVideoQueries.climbVideo(null, { id }, world.climber)).resolves.toMatchObject({
      state: 'READY',
      removedReason: null,
      appeal: null,
      waitingFor: { id: friend },
    });
    await expect(world.inQueue(id)).resolves.toMatchObject({
      video: { removedReason: 'CHECKING', climber: { id: filmer }, waitingFor: { id: friend } },
    });
  });

  it.each([
    ['TAKE_DOWN', 'TAKEN_DOWN'],
    ['LEAVE_UP', 'GONE'],
  ] as const)('ends as a no after %s', async (decision, reportOutcome) => {
    const id = await reported();
    await world.decide(id, decision);
    await expect(world.inQueue(id)).resolves.toBeUndefined();
    await runHostedBetaCleanup();
    await isGone(id);
    await expect(world.noticesOf(filmer)).resolves.toEqual([
      { type: 'climb_video_not_approved', actorId: friend, entityId: id },
    ]);
    const told = await db.select().from(schema.climbVideoNotices).where(eq(schema.climbVideoNotices.videoId, id));
    expect(told.flatMap(({ reportOutcome: outcome }) => outcome ?? [])).toEqual([reportOutcome]);
  });

  it.each([
    ['blocks whoever filmed it', () => blockUser(friend, filmer)],
    ['is blocked by them', () => blockUser(filmer, friend)],
    ['says no as well', (id: string) => world.decline(id)],
    ['deletes their account', () => db.delete(users).where(eq(users.id, friend))],
  ])('is still there for an admin when the friend %s', async (_what, then) => {
    const id = await reported();
    await then(id);
    await runHostedBetaCleanup();
    expect(await world.row(id)).toMatchObject({ userId: filmer });
    await expect(world.inQueue(id)).resolves.toMatchObject({ reports: [{ reason: 'DID_NOT_AGREE' }] });
    await expect(world.noticesOf(filmer)).resolves.toEqual([]);
    await world.decide(id, 'TAKE_DOWN');
    await runHostedBetaCleanup();
    await isGone(id);
  });

  it('says nothing about a block, also once that is lifted', async () => {
    const id = await reported();
    await blockUser(friend, filmer);
    await world.decide(id, 'TAKE_DOWN');
    await unblockUser(friend, filmer);
    await runHostedBetaCleanup();
    await isGone(id);
    await expect(world.noticesOf(filmer)).resolves.toEqual([]);
  });

  it('leaves whoever filmed it the choice to cancel', async () => {
    const id = await reported();
    await expect(world.cancel(id)).resolves.toBe(true);
    await isGone(id);
    await expect(typesFor(friend)).resolves.toContain('climb_video_report_resolved');
  });
});

it('names who filmed it to an admin, also for somebody whose account is private', async () => {
  const id = await world.filmed();
  await world.approve(id);
  await db.insert(schema.userProfiles).values({ userId: filmer, isPrivate: true });
  await world.reportByAnybody(id, 'DID_NOT_AGREE');
  await expect(world.inQueue(id)).resolves.toMatchObject({
    video: { climber: { id: friend }, filmedBy: { id: filmer } },
  });
});

it('answers a late no honestly when whoever filmed it is gone', async () => {
  const id = await world.filmed();
  await world.approve(id);
  await db.delete(users).where(eq(users.id, filmer));
  await expect(world.decline(id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_UNAVAILABLE'));
  expect(await world.row(id)).toMatchObject({ userId: friend, filmedById: null });
});
