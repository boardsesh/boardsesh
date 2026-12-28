import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { readCommentRefusal } from '@boardsesh/graphql/errors';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { climbVideoMutations, climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { socialCommentSubscriptions } from '../graphql/resolvers/social/comment-subscriptions';
import { insertComment, socialCommentMutations, socialCommentQueries } from '../graphql/resolvers/social/comments';
import { en } from '../services/comment-filter/lists/en';
import { acceptRules } from '../services/hosted-beta/rules';
import { signedOut, viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, refusedWith, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { agreeToRules, comment, commentCounts, switchVideosOn, thread, writeComment } from './helpers/video-comments';

const { comments, hostedBetaVideos: videos, userBlocks } = schema;
const notAvailable = 'Content not available';

let world: ClimbVideoReviewWorld;
const as = (name: keyof ClimbVideoReviewWorld['people']) => viewer(world.people[name]);
const counts = (ctx: ConnectionContext) => commentCounts(world.on, ctx);
const edit = (commentUuid: string, body: string, ctx: ConnectionContext) =>
  socialCommentMutations.updateComment(null, { input: { commentUuid, body } }, ctx);
const written = async (videoId: string) =>
  (await db.select().from(comments).where(eq(comments.entityId, videoId)).orderBy(comments.id)).map(({ body }) => body);

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  switchVideosOn();
  await agreeToRules(Object.values(world.people));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('comments on a video', () => {
  it('can be read by whoever watches it, with replies one level deep', async () => {
    const id = await world.addVideo();
    const first = await comment(id, as('stranger'), 'How was the crimp?');
    const reply = await comment(id, as('owner'), 'Sharp', first.uuid);
    await comment(id, as('follower'), 'Strong');

    for (const reader of [as('setter'), as('owner')]) {
      await expect(thread(id, reader)).resolves.toEqual(['How was the crimp?', 'Strong']);
      await expect(thread(id, reader, first.uuid)).resolves.toEqual(['Sharp']);
      await expect(counts(reader)).resolves.toEqual({ [id]: 3 });
    }
    // Comments go with watching, and signed out nobody watches.
    await expect(thread(id, signedOut())).resolves.toEqual([]);
    await expect(thread(id, signedOut(), first.uuid)).resolves.toEqual([]);
    await expect(counts(signedOut())).resolves.toEqual({});
    await expect(comment(id, as('stranger'), 'Ouch', reply.uuid)).rejects.toMatchObject(refusedWith('BAD_USER_INPUT'));
    await expect(comment(id, signedOut())).rejects.toThrow('Authentication required');
    // Deeper is still fine under everything else.
    const on = { entityType: 'climb', entityId: world.on.climbUuid, body: 'Nice' };
    const add = (parentCommentUuid?: string) =>
      socialCommentMutations.addComment(null, { input: { ...on, parentCommentUuid } }, as('stranger'));
    const deep = await add((await add((await add()).uuid)).uuid);
    expect(deep.body).toBe('Nice');
  });

  it('go with watching: without it nothing to read, no count and a clear no', async () => {
    const id = await world.addVideo();
    const mine = await comment(id, as('stranger'), 'Nice');
    const other = await comment(id, as('stranger'), 'Strong');
    const access = () => climbVideoQueries.climbVideoAccess(null, {}, as('stranger'));
    await expect(access()).resolves.toMatchObject({ commentsOpen: true });

    for (const flags of ['climb-video-posting', 'climb-video-posting,climb-video-watching=false']) {
      vi.stubEnv('FEATURE_FLAG_OVERRIDES', flags);
      await expect(access()).resolves.toMatchObject({ commentsOpen: false });
      for (const reader of [as('stranger'), as('owner'), signedOut()]) {
        await expect(thread(id, reader)).resolves.toEqual([]);
        expect(Object.values(await counts(reader))).toEqual([]);
        const { subscribe } = socialCommentSubscriptions.commentUpdates;
        const live = subscribe(null, { entityType: 'climb_video', entityId: id }, reader);
        await expect(live.next()).resolves.toMatchObject({ done: true });
      }
      const off = refusedWith('CLIMB_VIDEO_COMMENTS_OFF');
      await expect(comment(id, as('stranger'))).rejects.toMatchObject(off);
      await expect(edit(mine.uuid, 'Changed', as('stranger'))).rejects.toMatchObject(off);
    }
    await expect(written(id)).resolves.toEqual(['Nice', 'Strong']);
    // Taking your own words back never waits for a switch.
    await socialCommentMutations.deleteComment(null, { commentUuid: mine.uuid }, as('stranger'));
    await climbVideoMutations.removeCommentFromClimbVideo(null, { commentUuid: other.uuid }, as('owner'));
    await expect(written(id)).resolves.toEqual([]);
  });

  it('need the rules that count now, and then take the same words', async () => {
    const id = await world.addVideo();
    const newcomer = viewer(await world.addPerson('newcomer'));
    const rules = refusedWith('CLIMB_VIDEO_RULES');
    await expect(comment(id, newcomer)).rejects.toMatchObject(rules);
    // Whoever agreed for their videos agreed to nothing about comments.
    await acceptRules(newcomer.userId, 1);
    await expect(comment(id, newcomer)).rejects.toMatchObject(rules);
    await climbVideoMutations.acceptClimbVideoRules(null, { version: CLIMB_VIDEO_RULES_VERSION }, newcomer);
    const { uuid } = await comment(id, newcomer);
    await db.delete(schema.climbVideoRulesAcceptances);
    await expect(edit(uuid, 'Changed', newcomer)).rejects.toMatchObject(rules);
    // Reading asks for nothing.
    await expect(thread(id, newcomer)).resolves.toEqual(['Nice']);
  });

  it('go through the word filter, a new one and an edit, on a video that takes comments', async () => {
    const id = await world.addVideo();
    const { uuid } = await comment(id, as('stranger'), 'Nice');
    // From the list, so that this file says nothing itself.
    const refused = `Well climbed, ${en.refused[0]}`;
    const words = refusedWith('COMMENT_WORDS_REFUSED');
    await expect(comment(id, as('stranger'), refused)).rejects.toMatchObject(words);
    await expect(edit(uuid, refused, as('stranger'))).rejects.toMatchObject(words);
    await expect(written(id)).resolves.toEqual(['Nice']);
  });

  it('are closed to a climber who may not post any more', async () => {
    const id = await world.addVideo();
    await climbVideoMutations.setClimbVideoPosting(
      null,
      { userId: world.people.stranger, allowed: false },
      world.admin,
    );
    const stopped = refusedWith('CLIMB_VIDEO_POSTING_STOPPED');
    await expect(comment(id, as('stranger'))).rejects.toMatchObject(stopped);
    await expect(comment(id, as('follower'))).resolves.toMatchObject({ body: 'Nice' });
  });

  it('have no thread of their own, which would go around the switch, the stop and the rules', async () => {
    const id = await world.addVideo();
    const first = await comment(id, as('stranger'));
    const reply = await comment(id, as('owner'), 'Sharp', first.uuid);
    for (const { uuid } of [first, reply]) {
      const on = { entityType: 'comment' as const, entityId: uuid };
      const add = { input: { ...on, body: 'Through the side door' } };
      await expect(socialCommentMutations.addComment(null, add, as('follower'))).rejects.toThrow(notAvailable);
      // One that is there anyway can't be read or changed either.
      const row = { ...on, uuid: randomUUID(), userId: world.people.follower, body: 'Was there' };
      await db.insert(comments).values(row);
      const read = await socialCommentQueries.comments(null, { input: on }, as('follower'));
      expect(read).toEqual({ comments: [], totalCount: 0, hasMore: false });
      const live = socialCommentSubscriptions.commentUpdates.subscribe(null, on, as('follower'));
      await expect(live.next()).resolves.toMatchObject({ done: true });
      await expect(edit(row.uuid, 'Changed', as('follower'))).rejects.toThrow(notAvailable);
    }
    // A comment on a climb keeps what it had.
    const onClimb = { entityType: 'climb', entityId: world.on.climbUuid, body: 'Nice' };
    const { uuid } = await socialCommentMutations.addComment(null, { input: onClimb }, as('stranger'));
    const under = { entityType: 'comment' as const, entityId: uuid };
    await socialCommentMutations.addComment(null, { input: { ...under, body: 'Same' } }, as('follower'));
    const read = await socialCommentQueries.comments(null, { input: under }, as('owner'));
    expect(read.comments.map(({ body }) => body)).toEqual(['Same']);
  });

  it.each<[string, Partial<typeof videos.$inferInsert>]>([
    ['uploading', { status: 'UPLOADING', generation: null, width: null, height: null }],
    ['hidden for a check', { hiddenAt: new Date(), hiddenReason: 'DID_NOT_AGREE' }],
    ['taken down', { hiddenAt: new Date(), hiddenReason: 'ABUSE', takenDownAt: new Date() }],
    ['a clip from the pilot', { postedAt: null }],
  ])('are closed while the video is %s, for its own climber too', async (_state, change) => {
    const id = await world.addVideo();
    const { uuid } = await writeComment(id, world.people.stranger);
    await db.update(videos).set(change).where(eq(videos.id, id));
    for (const ctx of [as('stranger'), as('owner')]) {
      await expect(comment(id, ctx)).rejects.toThrow(notAvailable);
      await expect(thread(id, ctx)).resolves.toEqual([]);
      expect((await counts(ctx))[id] ?? 0).toBe(0);
    }
    await expect(edit(uuid, 'Changed', as('stranger'))).rejects.toThrow(notAvailable);
    await expect(written(id)).resolves.toEqual(['Nice']);
  });

  it('are closed to whoever may not watch it', async () => {
    const id = await world.addVideo();
    const { owner, stranger, setter } = world.people;
    await writeComment(id, world.people.follower);
    await db.insert(userBlocks).values([
      { blockerId: owner, blockedId: stranger },
      { blockerId: setter, blockedId: owner },
    ]);
    await world.report(id, 'NOT_THE_CLIMB', as('member'));
    for (const name of ['stranger', 'setter', 'member'] as const) {
      await expect(comment(id, as(name))).rejects.toThrow(notAvailable);
      await expect(thread(id, as(name))).resolves.toEqual([]);
    }
    await db.insert(schema.userProfiles).values({ userId: owner, isPrivate: true });
    await expect(comment(id, as('pending'))).rejects.toThrow(notAvailable);
    await expect(thread(id, signedOut())).resolves.toEqual([]);
    await expect(comment(id, as('follower'), 'Strong')).resolves.toMatchObject({ body: 'Strong' });

    const onWall = await world.addVideo({}, await world.addClimb(world.onWall));
    await expect(comment(onWall, as('follower'))).rejects.toThrow(notAvailable);
    await expect(comment(onWall, as('insider'))).resolves.toMatchObject({ body: 'Nice' });
  });

  it('refuses in words that the app and www know, because these have no code', async () => {
    const [id, hidden] = [await world.addVideo(), await world.addVideo()];
    const first = await writeComment(id, world.people.stranger);
    await writeComment(id, world.people.follower, 'Still here', first.id);
    await climbVideoMutations.removeCommentFromClimbVideo(null, { commentUuid: first.uuid }, as('owner'));
    const { uuid } = await writeComment(hidden, world.people.stranger);
    await db.update(videos).set({ hiddenAt: new Date(), hiddenReason: 'ABUSE' }).where(eq(videos.id, hidden));
    const onComment = { entityType: 'comment', entityId: uuid, body: 'Nice' };
    const refusals = [
      comment(hidden, as('stranger')),
      edit(uuid, 'Changed', as('stranger')),
      socialCommentMutations.addComment(null, { input: onComment }, as('stranger')),
      comment(id, as('stranger'), 'Me too', randomUUID()),
      comment(id, as('stranger'), 'Me too', first.uuid),
    ].map((answer) =>
      answer.then(
        () => 'went up',
        (error: Error) => readCommentRefusal({ response: { errors: [error] } }) ?? error.message,
      ),
    );
    await expect(Promise.all(refusals)).resolves.toEqual(['gone', 'gone', 'gone', 'parentGone', 'parentGone']);
  });

  it('waits for a video that is on its way out, so none can land after the others were deleted', async () => {
    const id = await world.addVideo();
    const isWaiting = sql`SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%hosted_beta_videos%'`;
    let refused: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      await tx.update(videos).set({ userId: null }).where(eq(videos.id, id));
      refused = expect(comment(id, as('stranger'))).rejects.toThrow(notAvailable);
      await vi.waitFor(async () => expect([...(await db.execute(isWaiting))]).toHaveLength(1), { timeout: 5000 });
    });
    await refused;
    await expect(written(id)).resolves.toEqual([]);
  });
});

describe('the number of comments on a video', () => {
  it('is what the viewer can read, for a whole list in one query', async () => {
    const [busy, quiet] = [await world.addVideo(), await world.addVideo()];
    const { stranger, follower, setter, member } = world.people;
    const byStranger = await writeComment(busy, stranger, 'By stranger');
    await writeComment(busy, follower, 'Under it', byStranger.id);
    await writeComment(busy, setter, 'By setter');
    const deleted = await writeComment(busy, member, 'Taken back');
    await writeComment(busy, follower, 'Still here', deleted.id);
    await db.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, deleted.id));
    // What it answered went with somebody's account, so no thread has a place for it.
    await writeComment(busy, follower, 'Under nothing', 999_999_999);

    await expect(counts(as('insider'))).resolves.toEqual({ [busy]: 4, [quiet]: 0 });
    // A block takes the comment and what is under it, both ways round.
    await db.insert(userBlocks).values({ blockerId: setter, blockedId: stranger });
    await expect(counts(as('setter'))).resolves.toEqual({ [busy]: 2, [quiet]: 0 });
    await expect(counts(as('stranger'))).resolves.toEqual({ [busy]: 3, [quiet]: 0 });
    await expect(thread(busy, as('setter'))).resolves.toEqual(['By setter', null]);
    await expect(thread(busy, as('stranger'))).resolves.toEqual(['By stranger', null]);

    const selects = vi.spyOn(db, 'select');
    await counts(as('stranger'));
    const forTwo = selects.mock.calls.length;
    await db.delete(videos).where(eq(videos.id, quiet));
    selects.mockClear();
    await counts(as('stranger'));
    expect(selects.mock.calls.length).toBe(forTwo);
  });

  it('counts a climber with a private account for their followers and for whoever posted the video', async () => {
    const id = await world.addVideo();
    const { stranger, setter } = world.people;
    await writeComment(id, stranger);
    await db.insert(schema.userProfiles).values({ userId: stranger, isPrivate: true });
    await db.insert(schema.userFollows).values({ followerId: setter, followingId: stranger });
    for (const [reader, total] of [
      [as('owner'), 1],
      [as('setter'), 1],
      [as('follower'), 0],
      [as('member'), 0],
    ] as const) {
      await expect(counts(reader)).resolves.toEqual({ [id]: total });
      await expect(thread(id, reader)).resolves.toHaveLength(total);
    }
  });
});

describe('keeping words out of the errors', () => {
  it('stores a comment without NULs, which PostgreSQL refuses', async () => {
    const id = await world.addVideo();
    await comment(id, as('stranger'), 'Ni\0ce');
    await expect(written(id)).resolves.toEqual(['Nice']);
    await expect(comment(id, as('stranger'), '\0')).rejects.toThrow('Comment body cannot be empty');
  });

  it('leaves the comment out of a query that fails', async () => {
    const body = 'Nobody should read this';
    const on = { entityType: 'climb_video' as const, entityId: randomUUID() };
    const failure = await insertComment({ ...on, userId: 'nobody', body }).catch((error: Error) => error);
    expect(failure).toMatchObject({
      message: expect.stringContaining('insert into "comments"'),
      cause: { code: '23503' },
    });
    const said = failure as Error & { params?: unknown };
    expect(JSON.stringify([said.message, said.stack, said.params, said.cause])).not.toContain(body);

    const id = await world.addVideo();
    const { uuid } = await comment(id, as('stranger'));
    await db.execute(sql`ALTER TABLE comments ADD CONSTRAINT short_for_test CHECK (length(body) < 10) NOT VALID`);
    try {
      const refused = await edit(uuid, body, as('stranger')).catch((error: Error) => error);
      expect(refused).toMatchObject({ cause: { code: '23514' } });
      const { message, stack, cause } = refused as Error;
      expect(JSON.stringify([message, stack, cause])).not.toContain(body);
    } finally {
      await db.execute(sql`ALTER TABLE comments DROP CONSTRAINT short_for_test`);
    }
  });
});
