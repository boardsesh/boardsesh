import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { transactionWithAfterCommit, type DbTransaction } from '../db/after-commit';
import { db } from '../db/client';
import { removeComment } from '../graphql/resolvers/social/comment-removal';
import { deleteVideoSocialRows } from '../services/hosted-beta/likes';
import { lockVideo } from '../services/hosted-beta/reports';
import { logger } from '../utils/logger';
import { countWaiting, untilWaiting } from './helpers/climber-report-world';
import {
  commentEvent,
  videoCommentNoticesWorld,
  type VideoCommentNoticesWorld,
} from './helpers/video-comment-notices-world';
import { writeComment } from './helpers/video-comments';

// A notice about a comment is written while somebody takes away what it is about.

const { comments, hostedBetaVideos: videos, notifications, users, votes } = schema;

let world: VideoCommentNoticesWorld;

beforeEach(async () => {
  world = await videoCommentNoticesWorld();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Work = () => Promise<unknown>;

/** `hold` stops `first` halfway. `second` starts then, and both go on together. */
async function atOnce(hold: (tx: DbTransaction) => Promise<unknown>, first: Work, second: Work) {
  const { settled } = await transactionWithAfterCommit(async (tx) => {
    await hold(tx);
    const one = first();
    await untilWaiting(1);
    const both = Promise.all([one, second()]);
    // Looked at again below. Until then a refusal is not an unhandled one.
    both.catch(() => undefined);
    await untilWaiting(2);
    return { settled: both };
  });
  return settled;
}

/** Any new notice waits for this, with everything it holds in hand. */
const holdNewNotices = (tx: DbTransaction) => tx.execute(sql`LOCK TABLE ${notifications} IN SHARE MODE`);
/** Any deletion waits for this, after the comments and the notices. */
const holdLikes = (tx: DbTransaction) => tx.select().from(votes).for('update');

// As `forgetVideo` does for a video without an owner.
const deleteVideo = (videoId: string) =>
  db.transaction(async (tx) => {
    await lockVideo(tx as DbTransaction, videoId);
    await deleteVideoSocialRows(tx as DbTransaction, videoId);
    await tx.delete(videos).where(eq(videos.id, videoId));
  });
const deleteComment = (_videoId: string, commentUuid: string) =>
  transactionWithAfterCommit((tx) => removeComment(tx, commentUuid, sql`true`));

it.each([
  ['its video', 'the notice', deleteVideo, 0],
  ['its video', 'the deletion', deleteVideo, 0],
  ['it', 'the notice', deleteComment, 1],
  ['it', 'the deletion', deleteComment, 1],
] as const)('leaves nothing about a comment when %s is deleted at once and %s was first', async (...on) => {
  const [, ahead, deleteIt, left] = on;
  const { owner, stranger, follower } = world.people;
  const id = await world.addVideo();
  const earlier = await world.say(id, stranger, 'First');
  const late = await writeComment(id, follower, 'Late');
  await db.insert(votes).values({ entityType: 'comment', entityId: late.uuid, userId: stranger, value: 1 });

  const tell = () => world.work(commentEvent(late));
  const remove = () => deleteIt(id, late.uuid);
  await (ahead === 'the notice' ? atOnce(holdNewNotices, tell, remove) : atOnce(holdLikes, remove, tell));

  const notices = await db.select().from(notifications).where(eq(notifications.entityId, id));
  expect(notices.map(({ recipientId, commentId }) => [recipientId, commentId])).toEqual(
    left ? [[owner, earlier.id]] : [],
  );
  await expect(db.select().from(comments).where(eq(comments.entityId, id))).resolves.toHaveLength(left);
});

it('waits for a video that is being hidden, and then tells nobody', async () => {
  const id = await world.addVideo();
  const written = await writeComment(id, world.people.stranger);
  const { told } = await transactionWithAfterCommit(async (tx) => {
    await tx.update(videos).set({ hiddenAt: new Date() }).where(eq(videos.id, id));
    const waits = world.work(commentEvent(written));
    await untilWaiting(1);
    return { told: waits };
  });
  await told;
  await expect(world.rowsFor(world.people.owner)).resolves.toEqual([]);
});

it.each(['owner', 'stranger', 'follower'] as const)(
  'holds nothing that the deletion of an account waits for, and then says nothing to or about it (%s)',
  async (name) => {
    const failed = vi.spyOn(logger, 'error');
    const { [name]: gone, stranger, follower } = world.people;
    const id = await world.addVideo();
    const parent = await writeComment(id, stranger);
    const reply = await writeComment(id, follower, 'Yes', parent.id);
    const { told } = await transactionWithAfterCommit(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, gone)).for('update');
      const waits = world.work(commentEvent(reply, parent.uuid));
      // Without a wait for the account it is stuck on the insert, with the video in hand.
      await expect.poll(countWaiting, { timeout: 5_000 }).toBeGreaterThan(0);
      await tx.delete(users).where(eq(users.id, gone));
      return { told: waits };
    });
    await told;
    const people = (await db.select().from(notifications)).flatMap((row) => [row.recipientId, row.actorId]);
    expect(people).not.toContain(gone);
    expect(failed).not.toHaveBeenCalled();
  },
);
