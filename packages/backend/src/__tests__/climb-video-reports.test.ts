import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ClimbVideoReportReason } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';

let world: ClimbVideoReviewWorld;
const stranger = () => viewer(world.people.stranger);
const follower = () => viewer(world.people.follower);
const owner = () => viewer(world.people.owner);
const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');

beforeEach(async () => {
  world = await climbVideoReviewWorld();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('reportClimbVideo', () => {
  it.each<[ClimbVideoReportReason, boolean]>([
    ['DID_NOT_AGREE', true],
    ['ABUSE', true],
    ['CHILD_OR_PRIVATE', true],
    ['NOT_THEIRS', false],
    ['NOT_THE_CLIMB', false],
    ['OTHER', false],
  ])('for %s, hiding it from everyone at once: %s', async (reason, hidesFromAll) => {
    const id = await world.addVideo();
    const { hlsUrl } = await world.playback(id, follower());
    await expect(world.report(id, reason, stranger(), '  Something is off here  ')).resolves.toBe(true);

    expect(await world.reportsOf(id)).toMatchObject([
      { reason, note: 'Something is off here', hidVideo: hidesFromAll, outcome: null },
    ]);
    expect(await world.inQueue(id)).toMatchObject({ waitingReports: 1 });
    // The reporter never sees it again, in any list.
    await expect(world.canWatch(id, stranger())).resolves.toBe(false);
    await expect(climbVideoQueries.climbVideos(null, world.on, stranger())).resolves.toEqual([]);
    await expect(climbVideoQueries.userVideos(null, { userId: owner().userId }, stranger())).resolves.toEqual([]);
    // Neither does anybody else, also with a link they already had.
    await expect(world.canWatch(id, follower())).resolves.toBe(!hidesFromAll);
    expect(world.worker.opens(hlsUrl)).toBe(!hidesFromAll);
    // The climber keeps it, and hears only that something is being checked.
    await expect(world.canWatch(id, owner())).resolves.toBe(true);
    const checking = { removedReason: 'CHECKING', removedUntil: null, appeal: null };
    const untouched = { removedReason: null, removedUntil: null, appeal: null };
    await expect(world.ownView(id)).resolves.toEqual(hidesFromAll ? checking : untouched);
    await expect(world.heardBy(world.people.owner)).resolves.toEqual(
      hidesFromAll ? [['climb_video_hidden', 'CHECKING']] : [],
    );
  });

  it('changes nothing the second time, whatever came of the first', async () => {
    const id = await world.addVideo();
    await world.report(id, 'NOT_THE_CLIMB', stranger());
    const before = await world.row(id);
    await expect(world.report(id, 'ABUSE', stranger())).resolves.toBe(true);
    await expect(world.report(id, 'NOT_THE_CLIMB', stranger())).resolves.toBe(true);
    expect(await world.row(id)).toEqual(before);
    expect(await world.reportsOf(id)).toMatchObject([{ reason: 'NOT_THE_CLIMB' }]);

    await world.decide(id, 'LEAVE_UP');
    await expect(world.report(id, 'ABUSE', stranger())).resolves.toBe(true);
    expect(await world.row(id)).toMatchObject({ hiddenAt: null, reviewSince: null });
    expect(await world.reportsOf(id)).toHaveLength(1);
    await expect(world.canWatch(id, stranger())).resolves.toBe(false);
  });

  it('makes one report of two at once', async () => {
    const id = await world.addVideo();
    const twice = [world.report(id, 'ABUSE', stranger()), world.report(id, 'ABUSE', stranger())];
    await expect(Promise.all(twice)).resolves.toEqual([true, true]);
    expect(await world.reportsOf(id)).toHaveLength(1);
    await expect(world.heardBy(world.people.owner)).resolves.toHaveLength(1);
  });

  it('is not for your own video', async () => {
    const id = await world.addVideo();
    await expect(world.report(id, 'ABUSE', owner())).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_OWN'));
    expect(await world.reportsOf(id)).toEqual([]);
    expect(await world.row(id)).toMatchObject({ hiddenAt: null });
  });

  it('says the same about every video that they can’t see', async () => {
    const onWall = await world.addClimb(world.onWall);
    const answers = await Promise.all(
      [
        world.addVideo({}, onWall),
        world.addVideo({ hiddenAt: new Date() }),
        world.addVideo({ postedAt: null }),
        world.addVideo({ status: 'PROCESSING', generation: null }),
        world.addVideo({ userId: null }),
        randomUUID(),
      ].map(async (id, index) => {
        const ctx = viewer(await world.addPerson('Person ' + index));
        return world.report(await id, 'ABUSE', ctx).catch((error: unknown) => error);
      }),
    );
    expect(answers).toHaveLength(6);
    for (const answer of answers) {
      expect(answer).toMatchObject({ message: 'Video unavailable', ...unavailable });
    }
    await expect(db.select().from(schema.climbVideoReports)).resolves.toEqual([]);
    // Somebody who may see the wall can report what is on it.
    const onTheWall = await world.addVideo({}, onWall);
    await expect(world.report(onTheWall, 'ABUSE', viewer(world.people.member))).resolves.toBe(true);
    await expect(world.report(onTheWall, 'ABUSE', { ...stranger(), isAuthenticated: false })).rejects.toThrow(
      'Authentication',
    );
  });

  it('wants a note for something else, and none that is too long', async () => {
    const id = await world.addVideo();
    for (const note of [undefined, '', '   ', 'too short']) {
      await expect(world.report(id, 'OTHER', stranger(), note)).rejects.toThrow('Say what is wrong');
    }
    await expect(world.report(id, 'ABUSE', follower(), 'x'.repeat(501))).rejects.toThrow('Say what is wrong');
    expect(await world.reportsOf(id)).toEqual([]);
    await expect(world.report(id, 'OTHER', viewer(world.people.member), 'Ten or more')).resolves.toBe(true);
    await expect(world.report(id, 'ABUSE', follower(), '  ')).resolves.toBe(true);
    expect(await world.reportsOf(id)).toMatchObject([{ note: 'Ten or more' }, { note: null }]);
  });

  it('works when nobody can post or watch any more', async () => {
    const id = await world.addVideo();
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(world.report(id, 'ABUSE', stranger())).resolves.toBe(true);
    expect(await world.row(id)).toMatchObject({ hiddenReason: 'ABUSE', workerConfirmed: true });
  });
});

describe('the instant hide', () => {
  it('is spent for a reason once an admin left the video up', async () => {
    const id = await world.addVideo();
    await world.reportByAnybody(id, 'ABUSE');
    await world.decide(id, 'LEAVE_UP');
    await expect(world.canWatch(id, follower())).resolves.toBe(true);

    await world.reportByAnybody(id, 'ABUSE');
    await expect(world.canWatch(id, follower())).resolves.toBe(true);
    expect(await world.inQueue(id)).toMatchObject({ waitingReports: 1, video: { removedReason: null } });
    // Nobody has looked at the video for this one.
    await world.reportByAnybody(id, 'CHILD_OR_PRIVATE');
    await expect(world.canWatch(id, follower())).resolves.toBe(false);
  });

  it('is spent too when an appeal brought the video back', async () => {
    const id = await world.addVideo();
    await world.reportByAnybody(id, 'DID_NOT_AGREE');
    await world.decide(id, 'TAKE_DOWN');
    await world.appeal(id);
    await world.decide(id, 'LEAVE_UP');
    await world.reportByAnybody(id, 'DID_NOT_AGREE');
    await expect(world.canWatch(id, follower())).resolves.toBe(true);
  });

  it('runs out for a climber until an admin agrees with them', async () => {
    const ids = await Promise.all(Array.from({ length: 7 }, () => world.addVideo()));
    // Not `report`: that has a limit per minute of its own.
    const [first, second, ...others] = ids;
    await db.insert(schema.climbVideoReports).values(
      others.slice(0, 4).map((videoId, index) => {
        const isWrong = index < 2;
        return {
          videoId,
          reporterId: world.people.stranger,
          reason: 'ABUSE' as const,
          hidVideo: true,
          ...(isWrong && { outcome: 'LEAVE_UP' as const, resolvedAt: new Date() }),
        };
      }),
    );
    await world.report(first, 'ABUSE', stranger());
    expect(await world.row(first)).toMatchObject({ hiddenReason: 'ABUSE' });
    // The sixth goes to the admins without hiding the video from others.
    await expect(world.report(second, 'ABUSE', stranger())).resolves.toBe(true);
    expect(await world.row(second)).toMatchObject({ hiddenAt: null, reviewSince: expect.any(Date) });
    expect(await world.reportsOf(second)).toMatchObject([{ hidVideo: false }]);
    // Anybody else still hides it.
    await world.report(second, 'ABUSE', follower());
    expect(await world.row(second)).toMatchObject({ hiddenReason: 'ABUSE' });

    await world.decide(first, 'TAKE_DOWN');
    await world.report(others[4], 'ABUSE', stranger());
    expect(await world.row(others[4])).toMatchObject({ hiddenReason: 'ABUSE' });
  });

  it('is not used up by a video that the owner of the wall took off', async () => {
    const onWall = await world.addClimb(world.onWall);
    const [first, second, third, ...others] = await Promise.all(
      Array.from({ length: 7 }, () => world.addVideo({}, onWall)),
    );
    const { member } = world.people;
    const open = { reporterId: member, reason: 'ABUSE', hidVideo: true } as const;
    await db.insert(schema.climbVideoReports).values(others.map((videoId) => ({ ...open, videoId })));
    // These two would be the fifth and the sixth, before and after our answer.
    for (const id of [first, second]) {
      await world.report(id, 'CHILD_OR_PRIVATE', viewer(member));
      expect(await world.row(id)).toMatchObject({ hiddenReason: 'CHILD_OR_PRIVATE' });
      await world.takeOffWall(id);
    }
    await world.decide(first, 'LEAVE_UP');
    await world.report(third, 'CHILD_OR_PRIVATE', viewer(member));
    expect(await world.row(third)).toMatchObject({ hiddenReason: 'CHILD_OR_PRIVATE' });
  });

  it('comes back a month after a report that was wrong', async () => {
    const [id, ...others] = await Promise.all(Array.from({ length: 6 }, () => world.addVideo()));
    const resolvedAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const wrong = { reporterId: world.people.stranger, reason: 'ABUSE', hidVideo: true, outcome: 'LEAVE_UP' } as const;
    await db.insert(schema.climbVideoReports).values(others.map((videoId) => ({ ...wrong, videoId, resolvedAt })));
    await world.report(id, 'ABUSE', stranger());
    expect(await world.row(id)).toMatchObject({ hiddenReason: 'ABUSE' });
  });

  it('counts right when a climber reports several at once', async () => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => world.addVideo()));
    const pending = await Promise.all(Array.from({ length: 3 }, () => world.addVideo()));
    const open = { reporterId: world.people.stranger, reason: 'ABUSE', hidVideo: true } as const;
    await db.insert(schema.climbVideoReports).values(pending.map((videoId) => ({ ...open, videoId })));
    await Promise.all(ids.map((id) => world.report(id, 'ABUSE', stranger())));
    const rows = await Promise.all(ids.map(world.row));
    expect(rows.filter(({ hiddenAt }) => hiddenAt)).toHaveLength(2);
  });

  it('has a limit per day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 5, 1) });
    const ids = await Promise.all(Array.from({ length: 31 }, () => world.addVideo()));
    for (const id of ids.slice(0, 30)) {
      vi.setSystemTime(Date.now() + 60_000);
      await world.report(id, 'NOT_THE_CLIMB', stranger());
    }
    vi.setSystemTime(Date.now() + 60_000);
    await expect(world.report(ids[30], 'NOT_THE_CLIMB', stranger())).rejects.toThrow('Rate limit');
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    await expect(world.report(ids[30], 'NOT_THE_CLIMB', stranger())).resolves.toBe(true);
  });

  it('has a limit per minute', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => world.addVideo()));
    for (const id of ids.slice(0, 5)) {
      await world.report(id, 'NOT_THE_CLIMB', stranger());
    }
    await expect(world.report(ids[5], 'NOT_THE_CLIMB', stranger())).rejects.toThrow('Rate limit');
    expect(await world.reportsOf(ids[5])).toEqual([]);
  });
});

describe('who reported', () => {
  it('stays with the admins', async () => {
    const id = await world.addVideo();
    const reporters = [world.people.stranger, world.people.follower];
    await world.report(id, 'NOT_THE_CLIMB', stranger(), 'It is the one next to it');
    await world.report(id, 'DID_NOT_AGREE', follower(), 'That is me in the red shirt');
    await world.decide(id, 'TAKE_DOWN');
    await world.appeal(id);
    await world.decide(id, 'TAKE_DOWN');

    // Everything the climber, another climber and each reporter can ask for.
    const { owner: ownerId, setter, stranger: strangerId, follower: followerId } = world.people;
    const asked = async (userId: string, others: string[]) => {
      const seen = JSON.stringify([
        await climbVideoQueries.climbVideos(null, world.on, viewer(userId)),
        await climbVideoQueries.userVideos(null, { userId: ownerId }, viewer(userId)),
        await world.noticesOf(userId),
      ]);
      for (const secret of [...others, 'red shirt', 'next to it', 'NOT_THE_CLIMB']) {
        expect(seen).not.toContain(secret);
      }
      return seen;
    };
    expect(await asked(ownerId, reporters)).toContain('DID_NOT_AGREE');
    await asked(setter, reporters);
    // Nor does a reporter hear about the other one, or what was wrong in the end.
    expect(await asked(strangerId, [followerId, ownerId])).not.toContain('DID_NOT_AGREE');
    await asked(followerId, [strangerId, ownerId]);
    for (const userId of Object.values(world.people)) {
      const rows = await db.select().from(schema.notifications).where(eq(schema.notifications.recipientId, userId));
      expect(rows.every(({ actorId }) => actorId === null)).toBe(true);
      const mine = viewer(userId);
      await expect(climbVideoQueries.climbVideoReports(null, {}, mine)).rejects.toThrow('Admin role required');
      await expect(climbVideoQueries.climbVideoPostingStops(null, {}, mine)).rejects.toThrow('Admin role required');
    }
  });

  it('is not in the decision that everybody else sees: a hidden video is just gone', async () => {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    const hidden = await world.playback(id, follower()).catch((error: unknown) => error);
    const unknown = await world.playback(randomUUID(), follower()).catch((error: unknown) => error);
    expect(hidden).toEqual(unknown);
    await expect(climbVideoQueries.climbVideos(null, world.on, follower())).resolves.toEqual([]);
  });

  it('is forgotten with their account, and the report stands', async () => {
    const id = await world.addVideo();
    await world.report(id, 'NOT_THEIRS', stranger());
    await db.delete(schema.users).where(eq(schema.users.id, world.people.stranger));
    expect(await world.reportsOf(id)).toMatchObject([{ reporterId: null, reason: 'NOT_THEIRS' }]);
    expect((await world.inQueue(id))!.reports).toMatchObject([{ reporter: null, reason: 'NOT_THEIRS' }]);
    await expect(world.decide(id, 'TAKE_DOWN')).resolves.toBe(true);
  });
});
