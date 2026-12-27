import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { expect } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { socialCommentMutations, socialCommentQueries } from '../../graphql/resolvers/social/comments';
import { socialVoteMutations, socialVoteQueries } from '../../graphql/resolvers/social/votes';
import { onLog, onVideo, type ThreadPlace } from '../../services/hosted-beta/log-thread';
import { climbVideoLogs } from './climb-video-logs';
import { climbVideoReviewWorld } from './climb-video-review-world';
import { signedOut, viewer } from './climb-video-world';

/** `climbVideoReviewWorld` with a log, a video on it, and one call for each thing people do at either end. */
export async function logThreadWorld() {
  const world = await climbVideoReviewWorld();
  const logs = climbVideoLogs(world);
  const tickUuid = await logs.addLog(world.on);
  const videoId = await world.addVideo({ tickUuid });
  const [log, video] = [onLog(tickUuid), onVideo(videoId)];

  type Name = keyof typeof world.people | 'signedOut';
  const as = (name: Name): ConnectionContext => (name === 'signedOut' ? signedOut() : viewer(world.people[name]));

  const like = (place: ThreadPlace, name: Name) =>
    socialVoteMutations.vote(null, { input: { ...place, value: 1 } }, as(name));
  /** A like that is just there, without a check and without telling anybody. */
  const giveLike = (place: ThreadPlace, name: keyof typeof world.people, value = 1) =>
    db.insert(schema.votes).values({ ...place, userId: world.people[name], value });
  const likesAt = async (place: ThreadPlace) =>
    (await db.select().from(schema.votes).where(isAt(schema.votes, place))).map(({ userId }) => userId).sort();

  /** As the app sends it: only on a log it says that it can show the rules. */
  const comment = (place: ThreadPlace, name: Name, body: string, parentCommentUuid?: string) => {
    const aboutLog = place.entityType === 'tick' ? { canShowVideoRules: true } : null;
    return socialCommentMutations.addComment(
      null,
      { input: { ...place, body, parentCommentUuid, ...aboutLog } },
      as(name),
    );
  };
  /** A comment that is just there. */
  async function giveComment(place: ThreadPlace, name: keyof typeof world.people, body: string, parent?: number) {
    const row = { ...place, uuid: randomUUID(), userId: world.people[name], body, parentCommentId: parent };
    const [written] = await db.insert(schema.comments).values(row).returning();
    return written;
  }

  /** What they read at this end, the oldest first. Nothing at all where it is closed to them. */
  async function read(place: ThreadPlace, name: Name): Promise<string[]> {
    const { comments, totalCount } = await socialCommentQueries.comments(null, { input: place }, as(name));
    expect(totalCount).toBe(comments.length);
    return comments.map(({ body }) => body ?? '-').reverse();
  }

  const logExtras = (uuids: string[], name: Name) => climbVideoQueries.logExtras(null, { tickUuids: uuids }, as(name));

  /**
   * [likes, whether one is theirs, comments] for each place that says so. Null for one that
   * isn't in the answer. A vote summary has no comments, and none at all looks like none that
   * they may know of.
   */
  async function numbers(name: Name) {
    const summary = async (place: ThreadPlace) => {
      const { upvotes, userVote } = await socialVoteQueries.voteSummary(null, place, as(name));
      return [upvotes, userVote === 1];
    };
    const [extras] = await logExtras([tickUuid], name);
    const listed = (await climbVideoQueries.climbVideos(null, world.on, as(name))).find(({ id }) => id === videoId);
    return {
      logSummary: await summary(log),
      videoSummary: await summary(video),
      extras: extras ? [extras.likeCount, extras.viewerLiked, extras.commentCount] : null,
      video: listed ? [listed.likeCount, listed.viewerLiked, listed.commentCount] : null,
    };
  }

  /** Everything that a climber can ask about likes and comments, as if nothing were there. */
  const nothing = { logSummary: [0, false], videoSummary: [0, false], extras: null, video: null };
  const same = (likes: number, isLiked: boolean, comments: number) => ({
    logSummary: [likes, isLiked],
    videoSummary: [likes, isLiked],
    extras: [likes, isLiked, comments],
    video: [likes, isLiked, comments],
  });

  return {
    ...world,
    ...logs,
    tickUuid,
    videoId,
    log,
    video,
    as,
    like,
    giveLike,
    likesAt,
    comment,
    giveComment,
    read,
    logExtras,
    numbers,
    nothing,
    same,
  };
}

const isAt = (table: typeof schema.votes, { entityType, entityId }: ThreadPlace) =>
  and(eq(table.entityType, entityType), eq(table.entityId, entityId), eq(table.value, 1));

export type LogThreadWorld = Awaited<ReturnType<typeof logThreadWorld>>;
