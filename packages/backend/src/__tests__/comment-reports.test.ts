import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { commentReportMutations } from '../graphql/resolvers/comment-reports';
import { socialCommentMutations, socialCommentQueries } from '../graphql/resolvers/social/comments';
import { socialVoteMutations } from '../graphql/resolvers/social/votes';
import { logger } from '../utils/logger';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { untilWaiting } from './helpers/climber-report-world';
import { commentReportWorld, type CommentReportWorld } from './helpers/comment-report-world';
import { commentCounts } from './helpers/video-comments';

const DAY = 24 * 60 * 60 * 1000;
const missing = refusedWith('NOT_FOUND');

let world: CommentReportWorld;
/** Writes the comment that gets reported. */
let author: string;
let reporter: ReturnType<typeof viewer>;

const block = (blockerId: string, blockedId: string) => db.insert(schema.userBlocks).values({ blockerId, blockedId });
const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

beforeEach(async () => {
  world = await commentReportWorld();
  author = world.people.stranger;
  reporter = viewer(world.people.follower);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('reportComment', () => {
  it.each(['climb', 'climb_video'] as const)(
    'takes a comment on a %s out of the reporter’s sight, with what is under it, and nobody else’s',
    async (entityType) => {
      const entityId = entityType === 'climb' ? world.on.climbUuid : await world.addVideo();
      const on = { entityType, entityId };
      const rude = await world.write(author, 'Rude', on);
      const answer = await world.write(reporter.userId, 'Stop that', on, rude.id);
      await world.write(world.people.setter, 'Me too', on, rude.id);
      await world.write(author, 'Nice', on);
      await expect(world.report(rude.uuid, reporter)).resolves.toBe(true);

      await expect(world.read(reporter, on)).resolves.toEqual(['Nice']);
      await expect(world.read(reporter, on, rude.uuid)).resolves.toEqual([]);
      // Signed out nobody reads comments on a video: they go with watching.
      const anybody = entityType === 'climb_video' ? viewer(world.people.member) : signedOut();
      const others = [viewer(author), viewer(world.people.setter), viewer(world.people.owner), anybody];
      for (const other of others) {
        await expect(world.read(other, on)).resolves.toEqual(['Rude', 'Nice']);
        await expect(world.read(other, on, rude.uuid)).resolves.toEqual(['Stop that', 'Me too']);
      }
      if (entityType === 'climb_video') {
        await expect(world.read(signedOut(), on)).resolves.toEqual([]);
        await expect(commentCounts(world.on, reporter)).resolves.toEqual({ [entityId]: 1 });
        await expect(commentCounts(world.on, others[0])).resolves.toEqual({ [entityId]: 4 });
      }
      // Nothing can be done with it any more, only taking your own words back.
      const vote = { entityType: 'comment', entityId: rude.uuid, value: 1 };
      await expect(socialVoteMutations.vote(null, { input: vote }, reporter)).rejects.toThrow('not available');
      const reply = { ...on, body: 'And another thing', parentCommentUuid: rude.uuid };
      await expect(socialCommentMutations.addComment(null, { input: reply }, reporter)).rejects.toThrow();
      await socialCommentMutations.deleteComment(null, { commentUuid: answer.uuid }, reporter);
    },
  );

  it('takes it out of the feed of everybody’s comments and out of the inbox', async () => {
    const setter = viewer(world.people.setter);
    const rude = await world.write(author);
    const about = { actorId: author, recipientId: setter.userId, commentId: rude.id, ...world.onClimb };
    await db.insert(schema.notifications).values({ ...about, uuid: randomUUID(), type: 'comment_on_climb' });
    const seenBy = async (ctx: typeof setter) => {
      const feed = await socialCommentQueries.globalCommentFeed(null, { input: { limit: 50 } }, ctx);
      return feed.comments.some(({ uuid }) => uuid === rude.uuid);
    };
    await expect(seenBy(setter)).resolves.toBe(true);
    await expect(world.noticesOf(setter.userId)).resolves.toHaveLength(1);
    await world.report(rude.uuid, setter);
    await expect(seenBy(setter)).resolves.toBe(false);
    await expect(seenBy(reporter)).resolves.toBe(true);
    await expect(world.noticesOf(setter.userId)).resolves.toEqual([]);
    // Its writer hears nothing, whoever reports and however many.
    await world.reportByAnybody(rude.uuid);
    await expect(world.noticesOf(author)).resolves.toEqual([]);
  });

  it('keeps what the reporter says and read, also when it is edited or deleted later', async () => {
    const rude = await world.write(author);
    await expect(world.report(rude.uuid, reporter, { reason: 'SPAM', note: '  Again  ' })).resolves.toBe(true);
    const edited = { commentUuid: rude.uuid, body: 'Kind' };
    await socialCommentMutations.updateComment(null, { input: edited }, viewer(author));
    await expect(world.read(reporter)).resolves.toEqual([]);
    await socialCommentMutations.deleteComment(null, { commentUuid: rude.uuid }, viewer(author));
    const said = { reason: 'SPAM', note: 'Again', seenBody: 'Rude', outcome: null };
    const whose = { authorId: author, reporterId: reporter.userId, ...world.onClimb };
    await expect(world.reports(rude.uuid)).resolves.toMatchObject([{ ...said, ...whose }]);
  });

  it('works on everything that takes comments', async () => {
    const { setter } = world.people;
    const gym = randomUUID();
    await db.insert(schema.gyms).values({ uuid: gym, slug: gym, name: 'The Cave', ownerId: setter, isPublic: true });
    const tick = randomUUID();
    await db.insert(schema.boardseshTicks).values({
      uuid: tick,
      userId: setter,
      climbUuid: world.on.climbUuid,
      boardType: 'kilter',
      angle: 40,
      status: 'send',
      climbedAt: '2026-12-01T10:00:00Z',
    });
    const proposal = randomUUID();
    await db.insert(schema.climbProposals).values({
      uuid: proposal,
      climbUuid: world.on.climbUuid,
      boardType: 'kilter',
      angle: 40,
      proposerId: setter,
      type: 'grade',
      proposedValue: '21',
      currentValue: '20',
    });
    const places: [SocialEntityType, string][] = [
      ['gym', gym],
      ['tick', tick],
      ['proposal', proposal],
    ];
    for (const [entityType, entityId] of places) {
      const on = { entityType, entityId };
      const { uuid } = await world.write(author, 'Rude', on);
      await expect(world.report(uuid, reporter)).resolves.toBe(true);
      await expect(world.reports(uuid)).resolves.toMatchObject([on]);
      await expect(world.read(reporter, on)).resolves.toEqual([]);
      await expect(world.read(signedOut(), on)).resolves.toEqual(['Rude']);
      await expect(world.inQueue(uuid)).resolves.toMatchObject({ ...on, body: 'Rude' });
    }
  });

  it('is not for your own comment, and not for somebody signed out', async () => {
    const { uuid } = await world.write(author);
    await expect(world.report(uuid, viewer(author))).rejects.toMatchObject(refusedWith('BAD_USER_INPUT'));
    const args = { commentUuid: uuid, reason: 'ABUSE' };
    await expect(commentReportMutations.reportComment(null, args, signedOut())).rejects.toThrow('Authentication');
    await expect(world.reports(uuid)).resolves.toEqual([]);
  });

  it('doesn’t tell a comment you can’t read from one that isn’t there', async () => {
    const [byBlocker, gone, onPrivate] = [
      await world.write(author),
      await world.write(world.people.setter),
      await world.write(author, 'Rude', { entityType: 'climb_video', entityId: await world.addVideo() }),
    ];
    await db.update(schema.comments).set({ deletedAt: new Date() }).where(eq(schema.comments.id, gone.id));
    const [select, transaction] = [vi.spyOn(db, 'select'), vi.spyOn(db, 'transaction')];
    const refuse = async (uuid: string, ctx = reporter) => {
      select.mockClear();
      const error = await failure(world.report(uuid, ctx));
      // As much work for one as for the other, or the time it takes tells them apart.
      return { error, queries: select.mock.calls.length, transactions: transaction.mock.calls.length };
    };
    const never = await refuse(randomUUID());
    expect(never.error).toMatchObject({ message: 'Not found', ...missing });
    await expect(refuse(gone.uuid)).resolves.toEqual(never);

    await block(author, reporter.userId);
    await expect(refuse(byBlocker.uuid)).resolves.toEqual(never);
    // A video of an account that is private now, seen by somebody who doesn't follow it.
    await db.insert(schema.userProfiles).values({ userId: world.people.owner, isPrivate: true });
    await expect(refuse(onPrivate.uuid, viewer(world.people.setter))).resolves.toEqual(never);
    await expect(db.select().from(schema.commentReports)).resolves.toEqual([]);
  });

  it('is once per climber and comment, also after an answer, and two at once are one', async () => {
    const info = vi.spyOn(logger, 'info');
    const { uuid } = await world.write(author);
    const twice = [world.report(uuid, reporter), world.report(uuid, reporter)];
    await expect(Promise.all(twice)).resolves.toEqual([true, true]);
    await world.decide(uuid, 'KEEP');
    await expect(world.report(uuid, reporter, { reason: 'SPAM' })).resolves.toBe(true);
    await expect(world.reports(uuid)).resolves.toMatchObject([{ reason: 'ABUSE', outcome: 'KEEP' }]);
    await expect(world.queue()).resolves.toMatchObject({ totalCount: 0 });
    // The log says that there is one, and never who from or what the comment says.
    const logged = info.mock.calls.filter(([message]) => (message as unknown) === '[Reports] Comment reported');
    expect(logged).toEqual([
      ['[Reports] Comment reported', { commentUuid: uuid, entityType: 'climb', reason: 'ABUSE' }],
    ]);
  });

  it('works with every switch off, by somebody who was stopped posting', async () => {
    const on = { entityType: 'climb_video' as const, entityId: await world.addVideo() };
    const { uuid } = await world.write(author, 'Rude', on);
    await db.insert(schema.climbVideoPostingStops).values({ userId: reporter.userId });
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    await expect(world.report(uuid, reporter)).resolves.toBe(true);
  });

  it('wants a note for something else, none that is too long, and takes the NULs out', async () => {
    const { uuid } = await world.write(author);
    for (const note of [undefined, '   ', 'too short', 'short' + '\0'.repeat(9)]) {
      await expect(world.report(uuid, reporter, { reason: 'OTHER', note })).rejects.toThrow('Say what is wrong');
    }
    const other = viewer(world.people.setter);
    await expect(world.report(uuid, other, { note: 'x'.repeat(501) })).rejects.toThrow('Say what is wrong');
    await expect(world.report(uuid, reporter, { reason: 'OTHER', note: 'He \0wrote it again' })).resolves.toBe(true);
    await expect(world.reports(uuid)).resolves.toMatchObject([{ note: 'He wrote it again' }]);
    await expect(world.report('nonsense', other)).rejects.toThrow('Invalid comment id');
  });

  it('has a limit per minute and per day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 5, 1) });
    const written = await Promise.all(Array.from({ length: 31 }, () => world.write(author)));
    const report = (index: number) => world.report(written[index].uuid, reporter);
    for (let index = 0; index < 5; index += 1) {
      await report(index);
    }
    await expect(report(5)).rejects.toThrow('Rate limit');
    // Five a minute, and the one that was refused counts for the minute only.
    for (let index = 5; index < 30; index += 1) {
      vi.setSystemTime(Date.now() + 2 * 60_000);
      await report(index);
    }
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await expect(report(30)).rejects.toThrow('Rate limit');
    vi.setSystemTime(Date.now() + DAY);
    await expect(report(30)).resolves.toBe(true);
  });

  it('gets no report in below the one an admin saw last', async () => {
    const { uuid, body } = await world.write(author);
    const [slow, quick] = [viewer(await world.addPerson('slow')), viewer(await world.addPerson('quick'))];
    const late: Promise<unknown>[] = [];
    const undone = db.transaction(async (tx) => {
      // The same one, not committed: the slow one has its id by now and has to wait.
      const row = { ...world.onClimb, commentUuid: uuid, authorId: author, seenBody: body };
      await tx.insert(schema.commentReports).values({ ...row, reporterId: slow.userId, reason: 'SPAM' });
      late.push(world.report(uuid, slow));
      await untilWaiting(1);
      late.push(world.report(uuid, quick));
      await untilWaiting(2);
      tx.rollback();
    });
    await expect(undone).rejects.toThrow('Rollback');
    await Promise.all(late);
    expect((await world.reports(uuid)).map(({ reporterId }) => reporterId)).toEqual([slow.userId, quick.userId]);
  });

  it('finds nothing when the comment is deleted at the same moment', async () => {
    const { uuid, id } = await world.write(author);
    let late: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      const isIt = and(eq(schema.comments.id, id));
      await tx.select().from(schema.comments).where(isIt).for('update');
      late = failure(world.report(uuid, reporter));
      await untilWaiting(1);
      await tx.update(schema.comments).set({ deletedAt: new Date() }).where(isIt);
    });
    await expect(late).resolves.toMatchObject(missing);
    await expect(world.reports(uuid)).resolves.toEqual([]);
  });
});
