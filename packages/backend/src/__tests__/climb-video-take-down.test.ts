import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../services/hosted-beta/lifecycle';
import { viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';

const DAY = 24 * 60 * 60 * 1000;
let world: ClimbVideoReviewWorld;
const stranger = () => viewer(world.people.stranger);
const follower = () => viewer(world.people.follower);
const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');
const inDays = (days: number) => new Date(Date.now() + days * DAY);

/** The Worker does not answer these any more, until the returned function is called. */
function cutOff(...actions: string[]) {
  const real = world.worker.fetch.getMockImplementation()!;
  world.worker.fetch.mockImplementation(async (url, init) => {
    if (actions.some((action) => url.endsWith('/' + action))) {
      throw new Error('Unreachable');
    }
    return real(url, init);
  });
  return () => world.worker.fetch.mockImplementation(real);
}

/** Until some other connection waits for a lock. */
const untilOneWaits = () =>
  vi.waitFor(
    async () => {
      const waiting = await db.execute(sql`SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`);
      expect(waiting).not.toHaveLength(0);
    },
    { timeout: 10_000 },
  );

beforeEach(async () => {
  world = await climbVideoReviewWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('telling the Worker', () => {
  it('is made up for by the sweep when it was out of reach', async () => {
    const id = await world.addVideo();
    const { hlsUrl } = await world.playback(id, follower());
    const reconnect = cutOff('hide', 'show');
    await expect(world.report(id, 'ABUSE', stranger())).resolves.toBe(true);
    // No new links from now on. The one that is out still works.
    await expect(world.canWatch(id, follower())).resolves.toBe(false);
    expect(world.worker.opens(hlsUrl)).toBe(true);
    await runHostedBetaCleanup();
    expect(await world.row(id)).toMatchObject({ workerConfirmed: false });

    reconnect();
    // It is the row that says so, so this needs none of the switches.
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await runHostedBetaCleanup();
    expect(world.worker.opens(hlsUrl)).toBe(false);
    expect(await world.row(id)).toMatchObject({ workerConfirmed: true });

    const calls = world.worker.calls.length;
    await runHostedBetaCleanup();
    expect(world.worker.calls).toHaveLength(calls);
  });

  it('is made up for when only the answer was lost', async () => {
    const id = await world.addVideo();
    world.worker.loseNextReply('hide');
    await world.report(id, 'ABUSE', stranger());
    expect(await world.row(id)).toMatchObject({ workerConfirmed: false });
    await runHostedBetaCleanup();
    expect(await world.row(id)).toMatchObject({ workerConfirmed: true });
    expect(world.worker.calls).toEqual(['hide', 'hide']);
  });

  it('is made up for when the answer was lost and the video comes back', async () => {
    const id = await world.addVideo();
    const { hlsUrl } = await world.playback(id, follower());
    world.worker.loseNextReply('hide');
    await world.report(id, 'ABUSE', stranger());
    expect(world.worker.opens(hlsUrl)).toBe(false);
    // Up again, as before the call that nobody heard back from. The Worker is not.
    await world.decide(id, 'LEAVE_UP');
    expect(world.worker.opens(hlsUrl)).toBe(true);
    expect(await world.row(id)).toMatchObject({ hiddenAt: null, workerConfirmed: true });
  });

  it.each<[string, (id: string) => Promise<unknown>]>([
    ['a report', (id) => world.report(id, 'CHILD_OR_PRIVATE', viewer(world.people.insider))],
    ['the owner of the wall', (id) => world.takeOffWall(id)],
    [
      'an admin',
      async (id) => {
        await world.report(id, 'NOT_THE_CLIMB', viewer(world.people.insider));
        await world.decide(id, 'TAKE_DOWN');
      },
    ],
  ])('is made up for when the answer was lost and %s hides the video again', async (_who, hideAgain) => {
    const member = viewer(world.people.member);
    const id = await world.addVideo({}, await world.addClimb(world.onWall));
    const { hlsUrl } = await world.playback(id, viewer(world.people.setter));
    await world.report(id, 'ABUSE', member);
    world.worker.loseNextReply('show');
    await world.decide(id, 'LEAVE_UP');
    expect(world.worker.opens(hlsUrl)).toBe(true);
    await hideAgain(id);
    expect(world.worker.opens(hlsUrl)).toBe(false);
    expect(await world.row(id)).toMatchObject({ hiddenAt: expect.any(Date), workerConfirmed: true });
  });

  it('happens once for as long as the video stays hidden', async () => {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    await world.decide(id, 'TAKE_DOWN');
    await world.appeal(id);
    await world.decide(id, 'TAKE_DOWN');
    expect(world.worker.calls).toEqual(['hide']);
  });

  it('is made up for when a video comes back', async () => {
    const id = await world.addVideo();
    const { hlsUrl } = await world.playback(id, follower());
    await world.report(id, 'ABUSE', stranger());
    const reconnect = cutOff('show');
    await world.decide(id, 'LEAVE_UP');
    expect(world.worker.opens(hlsUrl)).toBe(false);
    reconnect();
    await runHostedBetaCleanup();
    expect(world.worker.opens(hlsUrl)).toBe(true);
  });

  it('ends with what was decided last, also when the first call is slow', async () => {
    const id = await world.addVideo();
    const real = world.worker.fetch.getMockImplementation()!;
    let arrive = () => {};
    const slow = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    world.worker.fetch.mockImplementation(async (url, init) => {
      if (url.endsWith('/hide')) {
        await slow;
      }
      return real(url, init);
    });
    const reported = world.report(id, 'ABUSE', stranger());
    await vi.waitFor(async () => expect(await world.row(id)).toMatchObject({ hiddenReason: 'ABUSE' }));
    const decided = world.decide(id, 'LEAVE_UP');
    await vi.waitFor(async () => expect(await world.row(id)).toMatchObject({ hiddenAt: null }));
    arrive();
    await Promise.all([reported, decided]);
    expect(world.worker.jobs.get(id)!.hidden).toBeFalsy();
    expect(await world.row(id)).toMatchObject({ hiddenAt: null, workerConfirmed: true });
  });
});

describe('thirty days after a take-down', () => {
  async function takenDown() {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    await world.decide(id, 'TAKE_DOWN');
    return id;
  }
  const isGone = async (id: string) => {
    const status = world.worker.jobs.get(id)!.status;
    const row = await world.row(id);
    expect(status === 'deleted').toBe(row === undefined);
    return row === undefined;
  };

  it('the files, the video and its reports are deleted', async () => {
    const id = await takenDown();
    await runHostedBetaCleanup(inDays(29.9));
    await expect(isGone(id)).resolves.toBe(false);
    await runHostedBetaCleanup(inDays(30.1));
    await expect(isGone(id)).resolves.toBe(true);
    expect(await world.reportsOf(id)).toEqual([]);
    // What people heard stays. The reporter had their answer, so no second one.
    await expect(world.heardBy(world.people.owner)).resolves.toContainEqual(['climb_video_taken_down', 'ABUSE']);
    await expect(world.heardBy(world.people.stranger)).resolves.toEqual([
      ['climb_video_report_resolved', 'TAKEN_DOWN'],
    ]);
  });

  it('they stay when the climber waits for another look, and go once that is turned down', async () => {
    const id = await takenDown();
    await world.appeal(id);
    await runHostedBetaCleanup(inDays(60));
    await expect(isGone(id)).resolves.toBe(false);
    await expect(world.inQueue(id)).resolves.toMatchObject({ playback: { hlsUrl: expect.any(String) } });
    await world.decide(id, 'TAKE_DOWN');
    await runHostedBetaCleanup(inDays(29.9));
    await expect(isGone(id)).resolves.toBe(false);
    await runHostedBetaCleanup(inDays(60));
    await expect(isGone(id)).resolves.toBe(true);
  });

  it('an appeal that comes at that very moment is not promised another look', async () => {
    const id = await takenDown();
    const { hostedBetaVideos: videos } = schema;
    let appealed: Promise<unknown> = Promise.resolve();
    await db.transaction(async (tx) => {
      await tx.update(videos).set({ userId: null }).where(eq(videos.id, id));
      appealed = world.appeal(id).catch((error: unknown) => error);
      await untilOneWaits();
    });
    await expect(appealed).resolves.toMatchObject(unavailable);
    expect(await world.row(id)).toMatchObject({ appealedAt: null, reviewSince: null });
  });

  it('they are tried again when the Worker is out of reach', async () => {
    const id = await takenDown();
    const reconnect = cutOff('delete');
    await runHostedBetaCleanup(inDays(31));
    expect(await world.row(id)).toMatchObject({ userId: null });
    // Out of everybody's sight, the climber's too.
    await expect(world.ownView(id)).resolves.toBeUndefined();
    await expect(world.queue()).resolves.toMatchObject({ items: [], totalCount: 0 });
    await expect(world.appeal(id)).rejects.toMatchObject(unavailable);
    reconnect();
    await runHostedBetaCleanup();
    await expect(isGone(id)).resolves.toBe(true);
  });

  it('nothing else goes, however long nobody looks', async () => {
    const [reported, checking, restored] = [await world.addVideo(), await world.addVideo(), await takenDown()];
    await world.reportByAnybody(reported, 'OTHER');
    await world.reportByAnybody(checking, 'ABUSE');
    await world.appeal(restored);
    await world.decide(restored, 'LEAVE_UP');
    await runHostedBetaCleanup(inDays(365));
    for (const id of [reported, checking, restored]) {
      await expect(isGone(id)).resolves.toBe(false);
    }
  });
});

describe('the owner of a wall', () => {
  let onWall: ClimbVideoReviewWorld['on'];
  const member = () => viewer(world.people.member);
  beforeEach(async () => {
    onWall = await world.addClimb(world.onWall);
  });

  it('can take a video off it, for good', async () => {
    const id = await world.addVideo({}, onWall);
    const { hlsUrl } = await world.playback(id, member());
    await expect(world.takeOffWall(id)).resolves.toBe(true);
    await expect(world.canWatch(id, member())).resolves.toBe(false);
    expect(world.worker.opens(hlsUrl)).toBe(false);
    await expect(world.ownView(id)).resolves.toMatchObject({
      removedReason: 'WALL_OWNER',
      removedUntil: expect.any(String),
      appeal: null,
    });
    await expect(world.appeal(id)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_APPEAL_CLOSED'));
    await expect(world.takeOffWall(id)).resolves.toBe(true);
    await expect(world.heardBy(world.people.owner)).resolves.toEqual([['climb_video_taken_down', 'WALL_OWNER']]);
    await expect(world.queue()).resolves.toMatchObject({ totalCount: 0 });
    await runHostedBetaCleanup(inDays(31));
    expect(await world.row(id)).toBeUndefined();
  });

  it('has the last word over an answer of ours', async () => {
    const [checking, appealed] = [await world.addVideo({}, onWall), await world.addVideo({}, onWall)];
    await world.report(checking, 'ABUSE', member());
    await world.report(appealed, 'ABUSE', viewer(world.people.insider));
    await world.decide(appealed, 'TAKE_DOWN');
    await world.appeal(appealed);
    for (const id of [checking, appealed]) {
      // The answer says nothing about the reports.
      await expect(world.takeOffWall(id)).resolves.toBe(true);
    }
    // The report still tells us something about the climber. The appeal has no use now.
    const { items } = await world.queue();
    expect(items).toMatchObject([{ video: { id: checking, removedReason: 'WALL_OWNER', appeal: null } }]);
    await world.decide(checking, 'LEAVE_UP');
    expect(await world.row(checking)).toMatchObject({ hiddenReason: 'WALL_OWNER', reviewSince: null });
    expect(world.worker.jobs.get(checking)!.hidden).toBe(true);
    // Not "it stays up", because it does not.
    await expect(world.heardBy(world.people.member)).resolves.toEqual([['climb_video_report_resolved', 'GONE']]);
    expect((await world.heardBy(world.people.owner)).filter(([type]) => type === 'climb_video_restored')).toEqual([]);
  });

  it('gives the climber thirty days from then, also after a long wait for our answer', async () => {
    const id = await world.addVideo({}, onWall);
    await world.report(id, 'ABUSE', member());
    await world.decide(id, 'TAKE_DOWN');
    await world.appeal(id);
    await db.update(schema.hostedBetaVideos).set({ takenDownAt: inDays(-40) });
    const before = Date.now();
    await world.takeOffWall(id);
    const { removedUntil } = (await world.ownView(id))!;
    expect(Date.parse(removedUntil!)).toBeGreaterThanOrEqual(before + 30 * DAY);
    await runHostedBetaCleanup(inDays(29.9));
    expect(await world.row(id)).toMatchObject({ userId: world.people.owner });
    await runHostedBetaCleanup(inDays(30.1));
    expect(await world.row(id)).toBeUndefined();
  });

  it('has a say over nothing else', async () => {
    const id = await world.addVideo({}, onWall);
    const elsewhere = await world.addVideo();
    for (const ctx of [member(), stranger(), viewer(world.people.owner), world.admin]) {
      await expect(world.takeOffWall(id, ctx)).rejects.toMatchObject(unavailable);
    }
    // They made this climb, but nobody owns a Kilter.
    await expect(world.takeOffWall(elsewhere)).rejects.toMatchObject(unavailable);
    await expect(world.takeOffWall(randomUUID())).rejects.toMatchObject(unavailable);
    const draft = await world.addVideo({ postedAt: null }, onWall);
    await expect(world.takeOffWall(draft)).rejects.toMatchObject(unavailable);
    // For their own there is delete, which leaves nothing behind.
    const own = await world.addVideo({ userId: world.people.setter }, onWall);
    await expect(world.takeOffWall(own)).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_OWN'));
    await db.update(schema.userBoards).set({ deletedAt: new Date() }).where(eq(schema.userBoards.uuid, world.wall));
    await expect(world.takeOffWall(id)).rejects.toMatchObject(unavailable);
    for (const untouched of [id, elsewhere, draft, own]) {
      expect(await world.row(untouched)).toMatchObject({ hiddenAt: null });
    }
  });
});

describe('a video that goes while its reports wait', () => {
  it('tells the reporters, whoever deleted it', async () => {
    const [deleted, orphaned] = [await world.addVideo(), await world.addVideo()];
    const { owner, stranger: first, follower: second, member } = world.people;
    await world.report(deleted, 'ABUSE', viewer(first));
    // Hidden by now, so this one never got as far as a report.
    await expect(world.report(deleted, 'NOT_THE_CLIMB', viewer(second))).rejects.toMatchObject(unavailable);
    await world.report(orphaned, 'OTHER', viewer(member), 'Something about it');
    await climbVideoMutations.deleteClimbVideo(null, { id: deleted }, viewer(owner));
    await expect(world.heardBy(first)).resolves.toEqual([['climb_video_report_resolved', 'GONE']]);
    await expect(world.heardBy(second)).resolves.toEqual([]);

    await db.delete(schema.users).where(eq(schema.users.id, owner));
    await runHostedBetaCleanup();
    await expect(world.heardBy(member)).resolves.toEqual([['climb_video_report_resolved', 'GONE']]);
    await expect(db.select().from(schema.climbVideoReports)).resolves.toEqual([]);
    // What is left of them names nobody.
    expect(JSON.stringify(await world.noticesOf(member))).not.toContain(owner);
  });

  it.each(['owner', 'stranger'] as const)('and a decision wait for each other when the %s leaves', async (leaver) => {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    const userId = world.people[leaver];
    const { hostedBetaVideos: videos, users } = schema;
    let decided: Promise<unknown> = Promise.resolve();
    // In the order in which an account is deleted: the account, its videos, the rest.
    await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      decided = world.decide(id, 'TAKE_DOWN').catch((error: unknown) => error);
      await untilOneWaits();
      await tx.update(videos).set({ userId: null }).where(eq(videos.userId, userId));
      await tx.delete(users).where(eq(users.id, userId));
    });
    if (leaver === 'owner') {
      await expect(decided).resolves.toMatchObject(unavailable);
      return;
    }
    await expect(decided).resolves.toBe(true);
    await expect(world.ownView(id)).resolves.toMatchObject({ removedReason: 'ABUSE' });
    const { climbVideoNotices: notices } = schema;
    const about = db.select().from(notices).where(eq(notices.videoId, id)).orderBy(notices.removedReason);
    await expect(about).resolves.toMatchObject([{ removedReason: 'ABUSE' }, { removedReason: 'CHECKING' }]);
  });
});
