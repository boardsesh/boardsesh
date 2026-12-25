import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { transactionWithAfterCommit, type DbTransaction } from '../db/after-commit';
import { db } from '../db/client';
import { deleteClimbReferenceRows } from '../graphql/resolvers/climbs/climb-cleanup';
import { removeComment } from '../graphql/resolvers/social/comment-removal';
import { holdCommentTarget } from '../graphql/resolvers/social/comment-target';
import { insertComment, socialCommentMutations } from '../graphql/resolvers/social/comments';
import { deleteTickSocialRows } from '../graphql/resolvers/ticks/tick-social-cleanup';
import { deleteVideoSocialRows } from '../services/hosted-beta/likes';
import { viewer } from './helpers/climb-video-world';
import { climbVideoReviewWorld, type ClimbVideoReviewWorld } from './helpers/climb-video-review-world';
import { untilWaiting } from './helpers/climber-report-world';
import { agreeToRules, comment, switchCommentsOn, writeComment } from './helpers/video-comments';

const { comments, notifications, votes } = schema;

let world: ClimbVideoReviewWorld;
const as = (name: keyof ClimbVideoReviewWorld['people']) => viewer(world.people[name]);
const remove = (commentUuid: string) => (tx: DbTransaction) => removeComment(tx, commentUuid, sql`true`);
const threadOf = async (videoId: string) =>
  (await db.select().from(comments).where(eq(comments.entityId, videoId)).orderBy(comments.id)).map(
    ({ body, deletedAt }) => [body, deletedAt !== null],
  );

beforeEach(async () => {
  world = await climbVideoReviewWorld();
  switchCommentsOn();
  await agreeToRules(Object.values(world.people));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each<[string, 'climb_video' | 'climb' | 'tick', (tx: DbTransaction, id: string) => Promise<unknown>]>([
  ['video', 'climb_video', deleteVideoSocialRows],
  ['climb', 'climb', (tx, id) => deleteClimbReferenceRows(tx, 'kilter', id)],
  ['log', 'tick', (tx, id) => deleteTickSocialRows(tx, [id])],
])('deletes a comment and the %s it is on at once, without the two waiting for each other', async (...item) => {
  const [, entityType, deleteItsRows] = item;
  const { stranger, follower } = world.people;
  const on = { entityType, entityId: randomUUID() };
  const [row] = await db
    .insert(comments)
    .values({ ...on, uuid: randomUUID(), userId: stranger, body: 'Nice' })
    .returning();
  await db.insert(votes).values({ ...on, userId: follower, value: 1 });
  const about = { actorId: stranger, recipientId: follower, commentId: row.id };
  await db.insert(notifications).values({ ...on, ...about, uuid: randomUUID(), type: 'comment_reply' });

  // Holding the like stops the item after the notices, with the comments still to go.
  const { settled } = await db.transaction(async (tx) => {
    await tx.select().from(votes).where(eq(votes.entityId, on.entityId)).for('update');
    const whole = db.transaction(async (other) => void (await deleteItsRows(other as DbTransaction, on.entityId)));
    await untilWaiting(1);
    const removal = transactionWithAfterCommit(remove(row.uuid));
    const both = Promise.allSettled([whole, removal]);
    await untilWaiting(2);
    return { settled: both };
  });
  await expect(settled).resolves.toEqual([
    { status: 'fulfilled', value: undefined },
    { status: 'fulfilled', value: false },
  ]);
  await expect(threadOf(on.entityId)).resolves.toEqual([]);
  await expect(db.select().from(notifications).where(eq(notifications.entityId, on.entityId))).resolves.toEqual([]);
});

/** Starts `second` while `first` has done its work and not said so yet. Gives what became of `second`. */
async function duringOf<T>(first: (tx: DbTransaction) => Promise<unknown>, second: () => Promise<T>) {
  const { settled } = await transactionWithAfterCommit(async (tx) => {
    await first(tx);
    const settledSecond = second().then(
      (value) => ({ value }),
      (error: Error) => ({ refused: error.message }),
    );
    await untilWaiting(1);
    return { settled: settledSecond };
  });
  return settled;
}

it('refuses an edit of a comment that is being deleted, and tells nobody its new words', async () => {
  const id = await world.addVideo();
  const row = await writeComment(id, world.people.stranger, 'Old');
  await writeComment(id, world.people.follower, 'Reply', row.id);
  const edit = () =>
    socialCommentMutations.updateComment(null, { input: { commentUuid: row.uuid, body: 'New' } }, as('stranger'));
  await expect(duringOf(remove(row.uuid), edit)).resolves.toEqual({ refused: 'Cannot edit a deleted comment' });
  await expect(threadOf(id)).resolves.toEqual([
    ['Old', true],
    ['Reply', false],
  ]);
});

it('refuses a reply to a comment that is being deleted', async () => {
  const id = await world.addVideo();
  const row = await writeComment(id, world.people.stranger, 'First');
  await writeComment(id, world.people.follower, 'Reply', row.id);
  const reply = () => comment(id, as('setter'), 'Too late', row.uuid);
  await expect(duringOf(remove(row.uuid), reply)).resolves.toEqual({ refused: 'Parent comment not found' });
  await expect(threadOf(id)).resolves.toEqual([
    ['First', true],
    ['Reply', false],
  ]);
});

it('keeps a place for a comment that gets a reply while it is being deleted', async () => {
  const id = await world.addVideo();
  const row = await writeComment(id, world.people.stranger, 'First');
  const reply = { entityType: 'climb_video' as const, entityId: id, userId: world.people.follower, body: 'Reply' };
  const write = async (tx: DbTransaction) => {
    await holdCommentTarget(tx, { ...reply, parentCommentUuid: row.uuid });
    await insertComment({ ...reply, parentCommentId: row.id, executor: tx });
  };
  const takeBack = () => socialCommentMutations.deleteComment(null, { commentUuid: row.uuid }, as('stranger'));
  await expect(duringOf(write, takeBack)).resolves.toEqual({ value: true });
  await expect(threadOf(id)).resolves.toEqual([
    ['First', true],
    ['Reply', false],
  ]);
});
