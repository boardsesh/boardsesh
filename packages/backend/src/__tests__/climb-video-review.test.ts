import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { graphql } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import type { ClimbVideoReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { schema as graphqlSchema } from '../graphql';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { pubsub } from '../pubsub';
import { acceptRules } from '../services/hosted-beta/rules';
import { viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';

const DAY = 24 * 60 * 60 * 1000;
let world: ClimbVideoReviewWorld;
const owner = () => viewer(world.people.owner);
const stranger = () => viewer(world.people.stranger);
const changed = refusedWith('CLIMB_VIDEO_REVIEW_CHANGED');
const resolve = (args: { id: string; decision: string; revision: number; reason?: string }, ctx = world.admin) =>
  climbVideoMutations.resolveClimbVideoReports(null, args, ctx);

beforeEach(async () => {
  world = await climbVideoReviewWorld();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the queue', () => {
  it('gives an admin the video, also when nobody else can watch it, and who said what', async () => {
    const onWall = await world.addClimb(world.onWall);
    const id = await world.addVideo({}, onWall);
    const { member, setter } = world.people;
    await world.report(id, 'NOT_THE_CLIMB', viewer(member), 'It is the one next to it');
    await world.report(id, 'CHILD_OR_PRIVATE', viewer(setter));
    const item = (await world.inQueue(id))!;
    expect(item).toMatchObject({
      video: { id, climbName: 'Climb ' + onWall.climbUuid, state: 'READY', isMine: false, removedReason: 'CHECKING' },
      revision: 2,
      waitingReports: 2,
      appealNote: null,
      postingStopped: false,
    });
    expect(item.reports).toMatchObject([
      { reason: 'CHILD_OR_PRIVATE', note: null, hidVideo: true, reporter: { id: setter, displayName: 'setter' } },
      { reason: 'NOT_THE_CLIMB', note: 'It is the one next to it', hidVideo: false, reporter: { id: member } },
    ]);
    expect(world.worker.opens(item.playback!.hlsUrl)).toBe(true);
    expect(world.worker.opens(item.video.posterUrl!)).toBe(true);
    // Being an admin opens the queue and nothing else.
    await expect(world.canWatch(id, world.admin)).resolves.toBe(false);
    await expect(climbVideoQueries.climbVideos(null, onWall, world.admin)).resolves.toEqual([]);

    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(world.inQueue(id)).resolves.toMatchObject({ playback: { hlsUrl: expect.any(String) } });
    vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', '');
    await expect(world.inQueue(id)).resolves.toMatchObject({ playback: null, video: { posterUrl: null } });
  });

  it('has the longest waiting first, and pages through them while others are decided', async () => {
    const since = new Date(Date.now() - DAY);
    const ids: string[] = [];
    for (const [index, age] of [3, 1, 1, 1, 2].entries()) {
      const reviewSince = new Date(since.getTime() - age * DAY);
      ids[index] = await world.addVideo({ reviewSince, reviewRevision: 1 });
      await db
        .insert(schema.climbVideoReports)
        .values({ videoId: ids[index], reason: 'OTHER', createdAt: reviewSince });
    }
    await world.addVideo();
    const expected = [ids[0], ids[4], ...[ids[1], ids[2], ids[3]].sort()];
    const idsOf = ({ items }: ClimbVideoReviewPage) => items.map(({ video }) => video.id);

    const first = await world.queue({ limit: 2 });
    expect(first).toMatchObject({ totalCount: 5, nextCursor: expect.any(String) });
    expect(idsOf(first)).toEqual(expected.slice(0, 2));
    // With an offset the next page would now skip one.
    await world.decide(expected[0], 'LEAVE_UP');
    // Another report on the same video does not send it to the back.
    await world.reportByAnybody(expected[3], 'OTHER');
    const second = await world.queue({ limit: 2, cursor: first.nextCursor });
    const third = await world.queue({ limit: 2, cursor: second.nextCursor });
    expect([...idsOf(second), ...idsOf(third)]).toEqual(expected.slice(2));
    expect(third).toMatchObject({ totalCount: 4, nextCursor: null });
    await expect(world.queue({ limit: 0 })).resolves.toMatchObject({ items: [{ video: { id: expected[1] } }] });
    await expect(world.queue({ cursor: 'nonsense' })).rejects.toThrow();
  });

  it('shows at most 50 reports of a video, the ones that wait first', async () => {
    const id = await world.addVideo({ reviewSince: new Date() });
    const answered = { videoId: id, reason: 'ABUSE', outcome: 'LEAVE_UP', resolvedAt: new Date() } as const;
    const old = { videoId: id, reason: 'NOT_THEIRS', createdAt: new Date(Date.now() - DAY) } as const;
    await db
      .insert(schema.climbVideoReports)
      .values([...Array.from({ length: 30 }, () => answered), ...Array.from({ length: 25 }, () => old)]);
    const { reports, waitingReports } = (await world.inQueue(id))!;
    expect(waitingReports).toBe(25);
    expect(reports.map(({ outcome }) => outcome)).toEqual([...Array(25).fill(null), ...Array(25).fill('LEAVE_UP')]);
  });

  it('leaves out a video whose climber is gone', async () => {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    await db.delete(schema.users).where(eq(schema.users.id, world.people.owner));
    await expect(world.queue()).resolves.toEqual({ items: [], nextCursor: null, totalCount: 0 });
    await expect(resolve({ id, decision: 'LEAVE_UP', revision: 1 })).rejects.toMatchObject(
      refusedWith('CLIMB_VIDEO_UNAVAILABLE'),
    );
  });
});

describe('a decision', () => {
  it('to take a video down stops it for good and tells everyone what they need to know', async () => {
    const id = await world.addVideo();
    const { hlsUrl } = await world.playback(id, stranger());
    await world.report(id, 'NOT_THEIRS', stranger());
    await world.report(id, 'NOT_THE_CLIMB', viewer(world.people.follower));
    expect(world.worker.opens(hlsUrl)).toBe(true);
    const before = Date.now();
    await world.decide(id, 'TAKE_DOWN');

    expect(world.worker.opens(hlsUrl)).toBe(false);
    await expect(world.canWatch(id, viewer(world.people.member))).resolves.toBe(false);
    const view = (await world.ownView(id))!;
    expect(view).toMatchObject({ removedReason: 'NOT_THEIRS', appeal: 'AVAILABLE' });
    expect(Date.parse(view.removedUntil!)).toBeGreaterThanOrEqual(before + 30 * DAY);
    expect(Date.parse(view.removedUntil!)).toBeLessThan(Date.now() + 30 * DAY + 1);
    await expect(world.canWatch(id, owner())).resolves.toBe(true);
    await expect(world.queue()).resolves.toMatchObject({ items: [] });
    expect(await world.reportsOf(id)).toMatchObject([
      { outcome: 'TAKE_DOWN', resolvedBy: world.admin.userId, resolvedAt: expect.any(Date) },
      { outcome: 'TAKE_DOWN' },
    ]);
    await expect(world.heardBy(world.people.owner)).resolves.toEqual([['climb_video_taken_down', 'NOT_THEIRS']]);
    for (const reporter of [world.people.stranger, world.people.follower]) {
      await expect(world.heardBy(reporter)).resolves.toEqual([['climb_video_report_resolved', 'TAKEN_DOWN']]);
    }
    await expect(world.heardBy(world.people.member)).resolves.toEqual([]);
  });

  it('gives the reason the admin picked, or else the gravest one', async () => {
    const [picked, gravest] = [await world.addVideo(), await world.addVideo()];
    for (const id of [picked, gravest]) {
      await world.reportByAnybody(id, 'OTHER');
      await world.reportByAnybody(id, 'ABUSE');
      await world.reportByAnybody(id, 'NOT_THE_CLIMB').catch(() => undefined);
    }
    await world.decide(picked, 'TAKE_DOWN', 'NOT_THE_CLIMB');
    await world.decide(gravest, 'TAKE_DOWN');
    await expect(world.ownView(picked)).resolves.toMatchObject({ removedReason: 'NOT_THE_CLIMB' });
    await expect(world.ownView(gravest)).resolves.toMatchObject({ removedReason: 'ABUSE' });
  });

  it('to leave a video up brings it back, with the links that were out', async () => {
    const id = await world.addVideo();
    const { hlsUrl } = await world.playback(id, viewer(world.people.follower));
    await world.report(id, 'DID_NOT_AGREE', stranger());
    expect(world.worker.opens(hlsUrl)).toBe(false);
    await world.decide(id, 'LEAVE_UP');
    expect(world.worker.opens(hlsUrl)).toBe(true);
    await expect(world.canWatch(id, viewer(world.people.follower))).resolves.toBe(true);
    await expect(world.canWatch(id, stranger())).resolves.toBe(false);
    await expect(world.ownView(id)).resolves.toEqual({ removedReason: null, removedUntil: null, appeal: null });
    await expect(world.heardBy(world.people.owner)).resolves.toEqual([
      ['climb_video_hidden', 'CHECKING'],
      ['climb_video_restored', null],
    ]);
    await expect(world.heardBy(world.people.stranger)).resolves.toEqual([['climb_video_report_resolved', 'LEFT_UP']]);
  });

  it('to leave up a video that was never hidden says nothing to its climber', async () => {
    const id = await world.addVideo();
    await world.report(id, 'NOT_THE_CLIMB', stranger());
    await world.decide(id, 'LEAVE_UP');
    await expect(world.noticesOf(world.people.owner)).resolves.toEqual([]);
    // Nor to the Worker, which never heard that it was in question.
    expect(world.worker.calls).toEqual([]);
  });

  it('does not count for a report the admin has not seen', async () => {
    const id = await world.addVideo();
    await world.report(id, 'NOT_THE_CLIMB', stranger());
    const { revision } = (await world.inQueue(id))!;
    await world.report(id, 'CHILD_OR_PRIVATE', viewer(world.people.follower));
    for (const decision of ['LEAVE_UP', 'TAKE_DOWN']) {
      await expect(resolve({ id, decision, revision })).rejects.toMatchObject(changed);
    }
    expect(await world.reportsOf(id)).toMatchObject([{ outcome: null }, { outcome: null }]);
    await expect(world.canWatch(id, viewer(world.people.member))).resolves.toBe(false);
    await expect(resolve({ id, decision: 'LEAVE_UP', revision: revision + 1 })).resolves.toBe(true);
  });

  it('is made once, when two admins press at the same time', async () => {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    const { revision } = (await world.inQueue(id))!;
    const outcomes = await Promise.allSettled([
      resolve({ id, decision: 'TAKE_DOWN', revision }),
      resolve({ id, decision: 'LEAVE_UP', revision }),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({ reason: changed });
    await expect(world.noticesOf(world.people.stranger)).resolves.toHaveLength(1);
    const { hiddenAt, takenDownAt, workerConfirmed } = await world.row(id);
    expect([takenDownAt !== null, world.worker.jobs.get(id)!.hidden]).toEqual(Array(2).fill(hiddenAt !== null));
    expect(workerConfirmed).toBe(true);
    // Nothing waits any more, so there is nothing to decide either.
    await expect(resolve({ id, decision: 'TAKE_DOWN', revision: revision + 1 })).rejects.toMatchObject(changed);
  });

  it('and a report at the same moment come one after the other', async () => {
    const id = await world.addVideo();
    await world.report(id, 'NOT_THE_CLIMB', stranger());
    const { revision } = (await world.inQueue(id))!;
    const [decided, reported] = await Promise.allSettled([
      resolve({ id, decision: 'LEAVE_UP', revision }),
      world.report(id, 'ABUSE', viewer(world.people.follower)),
    ]);
    expect(reported.status).toBe('fulfilled');
    // Whoever was first: the new report is still open, and hides the video.
    expect(await world.reportsOf(id)).toMatchObject([
      { outcome: decided.status === 'fulfilled' ? 'LEAVE_UP' : null },
      { outcome: null, hidVideo: true },
    ]);
    expect(await world.row(id)).toMatchObject({ hiddenReason: 'ABUSE', reviewSince: expect.any(Date) });
    expect(world.worker.jobs.get(id)!.hidden).toBe(true);
  });

  it('is for admins alone', async () => {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    const scoped = viewer(await world.addPerson('kilter admin'));
    await db.insert(schema.communityRoles).values({ userId: scoped.userId, role: 'admin', boardType: 'kilter' });
    for (const ctx of [owner(), stranger(), scoped]) {
      await expect(resolve({ id, decision: 'LEAVE_UP', revision: 1 }, ctx)).rejects.toThrow('Admin role required');
      const switched = climbVideoMutations.setClimbVideoPosting(null, { userId: ctx.userId, allowed: true }, ctx);
      await expect(switched).rejects.toThrow('Admin role required');
    }
  });
});

describe('an appeal', () => {
  const closed = refusedWith('CLIMB_VIDEO_APPEAL_CLOSED');
  async function takenDown() {
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    await world.decide(id, 'TAKE_DOWN');
    return id;
  }

  it('puts the video back in the queue once, and holds the deletion', async () => {
    const id = await takenDown();
    await expect(world.appeal(id, ' It is only chalk ')).resolves.toBe(true);
    const waiting = { removedReason: 'ABUSE', removedUntil: null, appeal: 'WAITING' };
    await expect(world.ownView(id)).resolves.toEqual(waiting);
    const item = await world.inQueue(id);
    // The report, the decision and the appeal.
    expect(item).toMatchObject({ revision: 3, waitingReports: 0, appealNote: 'It is only chalk', video: waiting });
    expect(item!.reports).toMatchObject([{ outcome: 'TAKE_DOWN' }]);
    await expect(world.appeal(id, 'Something else')).resolves.toBe(true);
    expect(await world.row(id)).toMatchObject({ appealNote: 'It is only chalk', reviewRevision: item!.revision });
  });

  it('that is turned down is the last one', async () => {
    const id = await takenDown();
    const { takenDownAt } = await world.row(id);
    await world.appeal(id);
    await world.decide(id, 'TAKE_DOWN');
    await expect(world.ownView(id)).resolves.toEqual({
      removedReason: 'ABUSE',
      removedUntil: new Date(takenDownAt!.getTime() + 30 * DAY).toISOString(),
      appeal: 'DECLINED',
    });
    await expect(world.appeal(id)).rejects.toMatchObject(closed);
    await expect(world.queue()).resolves.toMatchObject({ totalCount: 0 });
    await expect(world.heardBy(world.people.owner)).resolves.toEqual([
      ['climb_video_hidden', 'CHECKING'],
      ['climb_video_taken_down', 'ABUSE'],
      ['climb_video_stays_down', 'ABUSE'],
    ]);
    // The reporter had their answer, and it is the same.
    await expect(world.heardBy(world.people.stranger)).resolves.toEqual([
      ['climb_video_report_resolved', 'TAKEN_DOWN'],
    ]);
  });

  it('that is granted brings the video back and tells the reporters that it changed', async () => {
    const id = await takenDown();
    await world.appeal(id);
    await world.decide(id, 'LEAVE_UP');
    await expect(world.canWatch(id, viewer(world.people.follower))).resolves.toBe(true);
    expect(world.worker.jobs.get(id)!.hidden).toBe(false);
    expect((await world.heardBy(world.people.owner)).at(-1)).toEqual(['climb_video_restored', null]);
    await expect(world.heardBy(world.people.stranger)).resolves.toEqual([
      ['climb_video_report_resolved', 'TAKEN_DOWN'],
      ['climb_video_report_resolved', 'LEFT_UP'],
    ]);
    // Taken down again for something new, it can be looked at again too.
    await world.reportByAnybody(id, 'CHILD_OR_PRIVATE');
    await world.decide(id, 'TAKE_DOWN');
    await expect(world.ownView(id)).resolves.toMatchObject({ appeal: 'AVAILABLE' });
  });

  it('is only for the climber, and only for a video that is taken down', async () => {
    const id = await takenDown();
    const up = await world.addVideo();
    const checking = await world.addVideo();
    await world.reportByAnybody(checking, 'ABUSE');
    const unavailable = refusedWith('CLIMB_VIDEO_UNAVAILABLE');
    for (const ctx of [stranger(), world.admin]) {
      await expect(world.appeal(id, undefined, ctx)).rejects.toMatchObject(unavailable);
    }
    await expect(world.appeal(randomUUID())).rejects.toMatchObject(unavailable);
    await expect(world.appeal(up)).rejects.toMatchObject(closed);
    await expect(world.appeal(checking)).rejects.toMatchObject(closed);
    await expect(world.appeal(id, 'x'.repeat(501))).rejects.toThrow('500 characters');
    expect(await world.row(id)).toMatchObject({ appealedAt: null, reviewSince: null });
    // Losing the right to post or to watch does not take this away.
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(world.appeal(id)).resolves.toBe(true);
  });
});

describe('stopping a climber', () => {
  const allow = (userId: string, allowed: boolean) =>
    climbVideoMutations.setClimbVideoPosting(null, { userId, allowed }, world.admin);
  const access = () => climbVideoQueries.climbVideoAccess(null, {}, owner());

  it('ends posting and nothing else, until it is allowed again', async () => {
    const { owner: userId } = world.people;
    const id = await world.addVideo();
    const file = { id: randomUUID(), angle: 40, isMirror: false, bytes: 4, muted: false };
    const input = { ...(await world.addClimb()), ...file };
    const post = () => climbVideoMutations.postClimbVideo(null, { input }, owner());
    await acceptRules(userId, CLIMB_VIDEO_RULES_VERSION);
    await expect(post()).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(access()).resolves.toMatchObject({ canPost: true, canWatch: true, postingStopped: false });

    await allow(userId, false);
    await expect(allow(userId, false)).resolves.toBe(true);
    // Also not the rest of one that is under way.
    await expect(post()).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_POSTING_STOPPED'));
    await expect(access()).resolves.toMatchObject({ canPost: false, canWatch: true, postingStopped: true });
    await expect(world.canWatch(id, stranger())).resolves.toBe(true);
    await world.report(id, 'ABUSE', stranger());
    await expect(world.inQueue(id)).resolves.toMatchObject({ postingStopped: true });
    await expect(climbVideoQueries.climbVideoPostingStops(null, {}, world.admin)).resolves.toMatchObject([
      { climber: { id: userId, displayName: 'owner' }, stoppedAt: expect.any(String) },
    ]);
    await expect(climbVideoMutations.deleteClimbVideo(null, { id }, owner())).resolves.toBe(true);

    await expect(allow(userId, true)).resolves.toBe(true);
    await expect(post()).resolves.toMatchObject({ state: 'UPLOADING' });
    await expect(climbVideoQueries.climbVideoPostingStops(null, {}, world.admin)).resolves.toEqual([]);
  });

  it('goes with the account, and outlives the admin who did it', async () => {
    await allow(world.people.owner, false);
    await allow(world.people.stranger, false);
    for (const gone of [world.admin.userId, world.people.stranger]) {
      await db.delete(schema.users).where(eq(schema.users.id, gone));
    }
    await expect(db.select().from(schema.climbVideoPostingStops)).resolves.toMatchObject([
      { userId: world.people.owner, stoppedBy: null },
    ]);
  });

  it('needs somebody to stop', async () => {
    await expect(allow(randomUUID(), false)).rejects.toMatchObject(refusedWith('NOT_FOUND'));
  });
});

describe('a notice', () => {
  it('goes out live after the commit, with the video and its climb', async () => {
    const publish = vi.spyOn(pubsub, 'publishNotificationEvent');
    const id = await world.addVideo();
    await world.report(id, 'ABUSE', stranger());
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(publish).toHaveBeenCalledWith(world.people.owner, {
      notification: expect.objectContaining({
        type: 'climb_video_hidden',
        actorId: null,
        climbUuid: world.on.climbUuid,
        climbName: 'Climb ' + world.on.climbUuid,
        climbVideoNotice: { videoId: id, removedReason: 'CHECKING', reportOutcome: null },
      }),
    });
  });

  it('comes through the schema in the grouped feed, one group per video', async () => {
    const [first, second] = [await world.addVideo(), await world.addVideo()];
    for (const id of [first, second]) {
      await world.report(id, 'ABUSE', stranger());
      await world.decide(id, 'TAKE_DOWN');
    }
    const source = `{ groupedNotifications { totalCount unreadCount groups {
      type actorCount actors { id } entityType entityId climbName climbUuid boardType climbLayoutId
      climbVideoNotice { videoId removedReason reportOutcome } } } }`;
    const ask = async (contextValue: unknown) => {
      const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue });
      expect(errors).toBeUndefined();
      return JSON.parse(JSON.stringify(data)).groupedNotifications;
    };
    const climb = { climbName: 'Climb ' + world.on.climbUuid, climbUuid: world.on.climbUuid, boardType: 'kilter' };
    const nobody = { actorCount: 0, actors: [], entityType: null };
    const groupsFor = (type: string, notice: object) =>
      [second, first].map((id) => ({
        ...nobody,
        ...climb,
        climbLayoutId: 1,
        type,
        entityId: id,
        climbVideoNotice: {
          videoId: id,
          removedReason: null,
          reportOutcome: null,
          ...notice,
        },
      }));
    const told = await ask(owner());
    expect(told).toMatchObject({ totalCount: 4, unreadCount: 4 });
    expect(told.groups.filter(({ type }: { type: string }) => type === 'climb_video_taken_down')).toEqual(
      groupsFor('climb_video_taken_down', { removedReason: 'ABUSE' }),
    );
    expect((await ask(stranger())).groups).toEqual(
      groupsFor('climb_video_report_resolved', { reportOutcome: 'TAKEN_DOWN' }),
    );
  });

  it('keeps the climb to itself once the recipient can’t open it', async () => {
    const onWall = await world.addClimb(world.onWall);
    const id = await world.addVideo({}, onWall);
    await world.report(id, 'ABUSE', viewer(world.people.member));
    const [notice] = await world.noticesOf(world.people.owner);
    expect(notice).toMatchObject({
      climbUuid: onWall.climbUuid,
      boardType: 'spray',
      climbVideoNotice: { videoId: id },
    });
    expect(notice.climbName).toBeFalsy();
    expect(JSON.stringify(notice)).not.toContain('Climb ');
  });
});
