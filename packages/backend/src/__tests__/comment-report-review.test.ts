import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { graphql } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { CommentReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { schema as graphqlSchema } from '../graphql';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { socialCommentMutations } from '../graphql/resolvers/social/comments';
import { pubsub } from '../pubsub';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { untilWaiting } from './helpers/climber-report-world';
import { commentReportWorld, type CommentReportWorld } from './helpers/comment-report-world';
import { commentCounts } from './helpers/video-comments';

const changed = refusedWith('COMMENT_REPORTS_CHANGED');
const empty = { items: [], nextCursor: null, totalCount: 0 };

let world: CommentReportWorld;
/** Writes the comment that gets reported. */
let author: string;
let reporter: ReturnType<typeof viewer>;

const deleteAccount = (id: string) => db.delete(schema.users).where(eq(schema.users.id, id));
const deleteOwn = (commentUuid: string) => socialCommentMutations.deleteComment(null, { commentUuid }, viewer(author));

beforeEach(async () => {
  world = await commentReportWorld();
  author = world.people.stranger;
  reporter = viewer(world.people.follower);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the queue', () => {
  it('says who reported a comment, for what, and what it said then and now', async () => {
    const question = await world.write(world.people.setter, 'Who set this?');
    const rude = await world.write(author, 'Rude', world.onClimb, question.id);
    await world.report(rude.uuid, reporter, { reason: 'OTHER', note: 'Not very kind' });
    const input = { commentUuid: rude.uuid, body: 'Ruder' };
    await socialCommentMutations.updateComment(null, { input }, viewer(author));
    await world.report(rude.uuid, viewer(world.people.setter));
    await climbVideoMutations.setClimbVideoPosting(null, { userId: author, allowed: false }, world.admin);

    const source = `{ commentReports { totalCount nextCursor items {
      commentUuid entityType entityId author { id displayName avatarUrl } body repliesTo commentedAt
      waitingReports waitingSince upTo postingStopped
      reports { id reason note reporter { id displayName avatarUrl } bodyThen createdAt outcome resolvedAt } } } }`;
    const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: world.admin });
    expect(errors).toBeUndefined();
    const [first, second] = await world.reports(rude.uuid);
    const person = (id: string, displayName: string) => ({ id, displayName, avatarUrl: null });
    const open = { outcome: null, resolvedAt: null };
    expect(JSON.parse(JSON.stringify(data)).commentReports).toEqual({
      totalCount: 1,
      nextCursor: null,
      items: [
        {
          ...world.onClimb,
          commentUuid: rude.uuid,
          author: person(author, 'stranger'),
          body: 'Ruder',
          repliesTo: 'Who set this?',
          commentedAt: rude.createdAt.toISOString(),
          waitingReports: 2,
          waitingSince: first.createdAt.toISOString(),
          upTo: String(second.id),
          postingStopped: true,
          reports: [
            {
              ...open,
              id: String(first.id),
              reason: 'OTHER',
              note: 'Not very kind',
              reporter: person(reporter.userId, 'follower'),
              bodyThen: 'Rude',
              createdAt: first.createdAt.toISOString(),
            },
            {
              ...open,
              id: String(second.id),
              reason: 'ABUSE',
              note: null,
              reporter: person(world.people.setter, 'setter'),
              bodyThen: null,
              createdAt: second.createdAt.toISOString(),
            },
          ],
        },
      ],
    });
  });

  it('keeps a comment that its author deleted, with the words that were reported', async () => {
    const [alone, answered] = [await world.write(author), await world.write(author, 'Ruder')];
    await world.write(world.people.setter, 'Stop that', world.onClimb, answered.id);
    for (const { uuid, body } of [alone, answered]) {
      await world.report(uuid, reporter);
      await deleteOwn(uuid);
      const gone = { ...world.onClimb, body: null, commentedAt: null, repliesTo: null, author: { id: author } };
      await expect(world.inQueue(uuid)).resolves.toMatchObject({ ...gone, reports: [{ bodyThen: body }] });
      await expect(world.decide(uuid, 'REMOVE')).resolves.toBe(true);
    }
    await expect(world.queue()).resolves.toEqual(empty);
  });

  it('has the longest waiting first, and pages through them while others are answered', async () => {
    const written = [];
    for (let index = 0; index < 5; index += 1) {
      const { uuid } = await world.write(author);
      await world.reportByAnybody(uuid);
      written.push(uuid);
    }
    // Another report doesn't send the first one to the back.
    await world.reportByAnybody(written[0]);
    const idsOf = ({ items }: CommentReviewPage) => items.map(({ commentUuid }) => commentUuid);
    const first = await world.queue({ limit: 2 });
    expect(first).toMatchObject({ totalCount: 5, nextCursor: expect.any(String) });
    expect(idsOf(first)).toEqual(written.slice(0, 2));
    // With an offset the next page would now skip one.
    await world.decide(written[0], 'KEEP');
    const second = await world.queue({ limit: 2, cursor: first.nextCursor });
    const third = await world.queue({ limit: 2, cursor: second.nextCursor });
    expect([...idsOf(second), ...idsOf(third)]).toEqual(written.slice(2));
    expect(third).toMatchObject({ totalCount: 4, nextCursor: null });
  });

  it('shows at most 50 reports of a comment, and leaves waiting what is over that', async () => {
    const { uuid, body } = await world.write(author);
    const waiting = { ...world.onClimb, commentUuid: uuid, authorId: author, seenBody: body, reason: 'SPAM' } as const;
    await db.insert(schema.commentReports).values(Array.from({ length: 52 }, () => waiting));
    const ids = (await world.reports(uuid)).map(({ id }) => String(id));
    const item = (await world.inQueue(uuid))!;
    expect(item).toMatchObject({ waitingReports: 52, upTo: ids[49] });
    expect(item.reports.map(({ id }) => id)).toEqual(ids.slice(0, 50));
    await world.decide(uuid, 'KEEP');
    await expect(world.inQueue(uuid)).resolves.toMatchObject({ waitingReports: 2, upTo: ids[51] });
  });

  it('never says to an admin that somebody reported them', async () => {
    const other = await world.addAdmin();
    const { uuid } = await world.write(world.admin.userId);
    const unreported = await world.write(world.admin.userId);
    await world.report(uuid, reporter);
    await expect(world.queue()).resolves.toEqual(empty);
    const { items } = await world.queue({}, other);
    expect(items).toMatchObject([{ commentUuid: uuid, author: { id: world.admin.userId }, waitingReports: 1 }]);
    // The same answer whether there is one or not.
    const { upTo } = items[0];
    for (const commentUuid of [uuid, unreported.uuid]) {
      await expect(world.resolve({ commentUuid, decision: 'KEEP', upTo })).rejects.toMatchObject(changed);
    }
    await expect(world.reports(uuid)).resolves.toMatchObject([{ outcome: null }]);
    await expect(world.resolve({ commentUuid: uuid, decision: 'KEEP', upTo }, other)).resolves.toBe(true);
  });

  it('is for admins alone, and so is an answer', async () => {
    const { uuid } = await world.write(author);
    await world.report(uuid, reporter);
    const { upTo } = (await world.inQueue(uuid))!;
    for (const ctx of [viewer(author), reporter, viewer(world.people.setter), await world.addAdmin('kilter')]) {
      await expect(world.queue({}, ctx)).rejects.toThrow('Admin role required');
      const answer = { commentUuid: uuid, decision: 'REMOVE', upTo } as const;
      await expect(world.resolve(answer, ctx)).rejects.toThrow('Admin role required');
    }
    const source = '{ commentReports { totalCount } }';
    const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: signedOut() });
    expect([data, errors?.length]).toEqual([null, 1]);
    await expect(world.reports(uuid)).resolves.toMatchObject([{ outcome: null }]);
  });
});

describe('an answer', () => {
  it('that removes it takes it away everywhere, from the counts and the inboxes too', async () => {
    const entityId = await world.addVideo();
    const on = { entityType: 'climb_video' as const, entityId };
    const answered = await world.write(world.people.setter, 'Nice', on);
    const rude = await world.write(author, 'Rude', on, answered.id);
    const about = { actorId: author, recipientId: world.people.setter, commentId: rude.id, ...on };
    await db.insert(schema.notifications).values({ ...about, uuid: randomUUID(), type: 'comment_reply' });
    await expect(world.noticesOf(world.people.setter)).resolves.toHaveLength(1);
    await world.report(rude.uuid, reporter);
    const { upTo } = (await world.inQueue(rude.uuid))!;
    await world.report(rude.uuid, viewer(world.people.insider), { reason: 'SPAM' });
    const live = vi.spyOn(pubsub, 'publishCommentEvent');
    // Also with the switches off, and for a video that is hidden meanwhile.
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    await expect(world.resolve({ commentUuid: rude.uuid, decision: 'REMOVE', upTo })).resolves.toBe(true);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching,climb-video-comments');

    for (const reader of [viewer(author), viewer(world.people.owner), signedOut()]) {
      await expect(world.read(reader, on, answered.uuid)).resolves.toEqual([]);
      await expect(commentCounts(world.on, reader)).resolves.toEqual({ [entityId]: 1 });
    }
    await expect(world.noticesOf(world.people.setter)).resolves.toEqual([]);
    expect(live).toHaveBeenCalledWith(
      `climb_video:${entityId}`,
      expect.objectContaining({ __typename: 'CommentDeleted', commentUuid: rude.uuid }),
    );
    // Without the comment there is nothing left to say about the report that came later.
    const said = { outcome: 'REMOVE', resolvedBy: world.admin.userId, resolvedAt: expect.any(Date) };
    await expect(world.reports(rude.uuid)).resolves.toMatchObject([said, said]);
    await expect(world.queue()).resolves.toEqual(empty);
    // Nobody hears of it: not its author, and not who reported it.
    for (const userId of [author, reporter.userId, world.people.insider]) {
      await expect(world.noticesOf(userId)).resolves.toEqual([]);
    }
  });

  it('that keeps it leaves it up, and out of sight for whoever reported it', async () => {
    const [{ uuid }, other] = [await world.write(author), await world.write(author, 'Another')];
    await world.report(uuid, reporter);
    await world.report(other.uuid, reporter);
    const { upTo } = (await world.inQueue(uuid))!;
    await world.reportByAnybody(uuid);
    await expect(world.resolve({ commentUuid: uuid, decision: 'KEEP', upTo })).resolves.toBe(true);
    await expect(world.reports(uuid)).resolves.toMatchObject([{ outcome: 'KEEP' }, { outcome: null }]);
    await expect(world.reports(other.uuid)).resolves.toMatchObject([{ outcome: null }]);
    // What came in since still waits, and what they looked at has its answer.
    await expect(world.inQueue(uuid)).resolves.toMatchObject({ waitingReports: 1 });
    await expect(world.resolve({ commentUuid: uuid, decision: 'REMOVE', upTo })).rejects.toMatchObject(changed);
    await expect(world.read(signedOut())).resolves.toEqual(['Rude', 'Another']);
    await expect(world.read(reporter)).resolves.toEqual([]);
  });

  it('is given once, when two admins press at the same time', async () => {
    const other = await world.addAdmin();
    const { uuid } = await world.write(author);
    await world.report(uuid, reporter);
    const { upTo } = (await world.inQueue(uuid))!;
    const both: Promise<boolean>[] = [];
    await db.transaction(async (tx) => {
      // Both are under way before either can write.
      await tx.select().from(schema.users).where(eq(schema.users.id, reporter.userId)).for('update');
      both.push(world.resolve({ commentUuid: uuid, decision: 'KEEP', upTo }));
      both.push(world.resolve({ commentUuid: uuid, decision: 'REMOVE', upTo }, other));
      await untilWaiting(2);
    });
    const outcomes = await Promise.allSettled(both);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({ reason: changed });
  });

  it('needs a comment and a report that can be there', async () => {
    const answer = { commentUuid: randomUUID(), decision: 'KEEP', upTo: '1' } as const;
    await expect(world.resolve(answer)).rejects.toMatchObject(changed);
    await expect(world.resolve({ ...answer, upTo: '1; DROP' })).rejects.toThrow('Not the id of a report');
    await expect(world.resolve({ ...answer, commentUuid: 'x' })).rejects.toThrow('Invalid comment id');
  });
});

describe('what goes along', () => {
  it('an account that reported or answered leaves the report standing', async () => {
    const [{ uuid }, other] = [await world.write(author), await world.addAdmin()];
    await world.report(uuid, reporter);
    await world.decide(uuid, 'KEEP');
    await world.reportByAnybody(uuid);
    for (const id of [reporter.userId, world.admin.userId]) {
      await deleteAccount(id);
    }
    const [answered, waiting] = await world.reports(uuid);
    expect([answered, waiting]).toMatchObject([
      { reporterId: null, resolvedBy: null, outcome: 'KEEP' },
      { reporterId: expect.any(String), outcome: null },
    ]);
    const [item] = (await world.queue({}, other)).items;
    expect(item.reports).toMatchObject([{ reporter: { displayName: 'anybody' } }, { reporter: null }]);
  });

  it('an account that is deleted at the same moment as the answer lets both through', async () => {
    const { uuid } = await world.write(author);
    await world.report(uuid, reporter);
    const { upTo } = (await world.inQueue(uuid))!;
    let answered: Promise<boolean> | undefined;
    await db.transaction(async (tx) => {
      // As a deletion does: first the account, and then what is left of it.
      const account = eq(schema.users.id, author);
      await tx.select().from(schema.users).where(account).for('update');
      answered = world.resolve({ commentUuid: uuid, decision: 'REMOVE', upTo });
      await untilWaiting(1);
      await tx.delete(schema.users).where(account);
    });
    await expect(answered).resolves.toBe(true);
    await expect(world.reports(uuid)).resolves.toEqual([]);
  });

  it('the account that wrote the comment, or the video it was on, takes the reports with it', async () => {
    const video = await world.addVideo();
    const onVideo = { entityType: 'climb_video' as const, entityId: video };
    const [first, second, elsewhere] = [
      await world.write(author, 'Rude', onVideo),
      await world.write(author, 'Ruder', onVideo),
      await world.write(author),
    ];
    for (const { uuid } of [first, second, elsewhere]) {
      await world.report(uuid, reporter);
    }
    await deleteOwn(first.uuid);
    await climbVideoMutations.deleteClimbVideo(null, { id: video }, viewer(world.people.owner));
    await expect(world.row(video)).resolves.toBeUndefined();
    await expect(world.queue()).resolves.toMatchObject({ totalCount: 1, items: [{ commentUuid: elsewhere.uuid }] });
    await expect(world.reports(first.uuid)).resolves.toEqual([]);
    await deleteAccount(author);
    await expect(world.queue()).resolves.toEqual(empty);
  });
});
