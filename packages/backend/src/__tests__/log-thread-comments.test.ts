import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { socialCommentSubscriptions } from '../graphql/resolvers/social/comment-subscriptions';
import { socialCommentMutations, socialCommentQueries } from '../graphql/resolvers/social/comments';
import type { ThreadPlace } from '../services/hosted-beta/log-thread';
import { acceptRules } from '../services/hosted-beta/rules';
import { refusedWith } from './helpers/climb-video-review-world';
import { logThreadWorld, type LogThreadWorld } from './helpers/log-thread-world';
import { agreeToRules } from './helpers/video-comments';

const { comments, hostedBetaVideos: videos } = schema;
let world: LogThreadWorld;
type Name = Parameters<LogThreadWorld['as']>[0];

beforeEach(async () => {
  world = await logThreadWorld();
  await agreeToRules(Object.values(world.people));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const placeOf = async (uuid: string) => {
  const [{ entityType, entityId }] = await db.select().from(comments).where(eq(comments.uuid, uuid));
  return { entityType, entityId };
};
const page = async (place: ThreadPlace, name: Name, input: Record<string, unknown>) => {
  const answer = await socialCommentQueries.comments(null, { input: { ...place, ...input } }, world.as(name));
  return { ...answer, bodies: answer.comments.map(({ body }) => body) };
};
const edit = (commentUuid: string, name: Name) =>
  socialCommentMutations.updateComment(null, { input: { commentUuid, body: 'Changed' } }, world.as(name));

describe('a comment', () => {
  it('stays where it was written, and a reply goes where its comment is', async () => {
    const [onLog, onVideo] = [
      await world.comment(world.log, 'stranger', 'on the log'),
      await world.comment(world.video, 'follower', 'on the video'),
    ];
    await expect(placeOf(onLog.uuid)).resolves.toEqual(world.log);
    await expect(placeOf(onVideo.uuid)).resolves.toEqual(world.video);

    // Each answered from the other end.
    const [toLog, toVideo] = [
      await world.comment(world.video, 'member', 'to the log', onLog.uuid),
      await world.comment(world.log, 'member', 'to the video', onVideo.uuid),
    ];
    expect(toLog).toMatchObject({ ...world.log, parentCommentUuid: onLog.uuid });
    expect(toVideo).toMatchObject({ ...world.video, parentCommentUuid: onVideo.uuid });
    for (const place of [world.log, world.video]) {
      const first = await page(place, 'stranger', {});
      expect(first.comments.map(({ body, replyCount }) => [body, replyCount])).toEqual([
        ['on the video', 1],
        ['on the log', 1],
      ]);
      await expect(page(place, 'stranger', { parentCommentUuid: onLog.uuid })).resolves.toMatchObject({
        bodies: ['to the log'],
        totalCount: 1,
      });
      await expect(page(place, 'stranger', { parentCommentUuid: onVideo.uuid })).resolves.toMatchObject({
        bodies: ['to the video'],
        totalCount: 1,
      });
      // One layer, as under a video, so the app that shows either has a place for all of it.
      await expect(world.comment(place, 'owner', 'deeper', toLog.uuid)).rejects.toMatchObject(
        refusedWith('BAD_USER_INPUT'),
      );
    }
  });

  it('takes no reply across to something that is no part of the conversation', async () => {
    const otherLog = { ...world.log, entityId: await world.addLog(world.on) };
    const there = await world.comment(otherLog, 'stranger', 'on another log');
    for (const place of [world.log, world.video]) {
      await expect(world.comment(place, 'follower', 'Hi', there.uuid)).rejects.toThrow('Parent comment');
      await expect(page(place, 'follower', { parentCommentUuid: there.uuid })).resolves.toMatchObject({ bodies: [] });
    }
  });

  it('comes in one order over both ends, page after page, also when two have the same time', async () => {
    const at = new Date('2026-12-01T12:00:00Z');
    const rows = Array.from({ length: 9 }, (_, index) => ({
      ...(index % 2 ? world.log : world.video),
      uuid: randomUUID(),
      userId: world.people.follower,
      body: String(index),
      // Three with each time.
      createdAt: new Date(at.getTime() + Math.floor(index / 3) * 1000),
    }));
    await db.insert(comments).values(rows);
    for (const place of [world.log, world.video]) {
      const seen: (string | null)[] = [];
      for (let offset = 0; offset < 9; offset += 2) {
        const { bodies, totalCount, hasMore } = await page(place, 'stranger', { sortBy: 'new', limit: 2, offset });
        expect(totalCount).toBe(9);
        expect(hasMore).toBe(offset + 2 < 9);
        seen.push(...bodies);
      }
      expect(seen).toEqual(['8', '7', '6', '5', '4', '3', '2', '1', '0']);
    }
  });
});

describe('writing on a log', () => {
  const stop = (name: keyof LogThreadWorld['people']) =>
    climbVideoMutations.setClimbVideoPosting(null, { userId: world.people[name], allowed: false }, world.admin);
  const hideVideo = () =>
    db.update(videos).set({ hiddenAt: new Date(), hiddenReason: 'ABUSE' }).where(eq(videos.id, world.videoId));

  it('is closed to a climber who may not post, while a video on it is there for others', async () => {
    const mine = await world.comment(world.log, 'stranger', 'before');
    const stopped = refusedWith('CLIMB_VIDEO_POSTING_STOPPED');
    await stop('stranger');
    for (const place of [world.log, world.video]) {
      await expect(world.comment(place, 'stranger', 'Hi')).rejects.toMatchObject(stopped);
    }
    await expect(edit(mine.uuid, 'stranger')).rejects.toMatchObject(stopped);
    // Reporting the video doesn't open the log for them: the others still read it under the video.
    await db.insert(schema.climbVideoReports).values({
      videoId: world.videoId,
      reporterId: world.people.stranger,
      reason: 'NOT_THE_CLIMB',
    });
    await expect(world.comment(world.log, 'stranger', 'Hi')).rejects.toMatchObject(stopped);
    // Nor does having had no videos at all in the pilot, or never having agreed to the rules.
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting=false,climb-video-watching=false');
    await db
      .delete(schema.climbVideoRulesAcceptances)
      .where(eq(schema.climbVideoRulesAcceptances.userId, world.people.stranger));
    await expect(world.comment(world.log, 'stranger', 'Hi')).rejects.toMatchObject(stopped);
    await expect(world.comment(world.log, 'follower', 'Hi')).resolves.toMatchObject(world.log);

    const plain = { ...world.log, entityId: await world.addLog(world.on) };
    await expect(world.comment(plain, 'stranger', 'Hi')).resolves.toMatchObject(plain);
    await hideVideo();
    await expect(world.comment(world.log, 'stranger', 'Hi')).resolves.toMatchObject(world.log);
  });

  it('needs the rules for videos only with a video there that they can watch', async () => {
    await db.delete(schema.climbVideoRulesAcceptances);
    const rules = refusedWith('CLIMB_VIDEO_RULES');
    await expect(world.comment(world.log, 'stranger', 'Hi')).rejects.toMatchObject(rules);
    const plain = { ...world.log, entityId: await world.addLog(world.on) };
    await expect(world.comment(plain, 'stranger', 'Hi')).resolves.toMatchObject(plain);

    // With videos off there is no video to read it under, and nobody hears of rules.
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(world.comment(world.log, 'stranger', 'Hi')).resolves.toMatchObject(world.log);
    vi.stubEnv('HOSTED_BETA_ENABLED', 'true');
    await hideVideo();
    await expect(world.comment(world.log, 'follower', 'Hi')).resolves.toMatchObject(world.log);
    await db.update(videos).set({ hiddenAt: null, hiddenReason: null }).where(eq(videos.id, world.videoId));
    await acceptRules(world.people.follower, CLIMB_VIDEO_RULES_VERSION);
    await expect(world.comment(world.log, 'follower', 'Hi')).resolves.toMatchObject(world.log);
  });

  it('takes a comment without the rules from a client that can’t show them, and only on the log', async () => {
    await db.delete(schema.climbVideoRulesAcceptances);
    // What the apps from before videos and www send.
    const send = (place: ThreadPlace, name: Name, more: { parentCommentUuid?: string } = {}) =>
      socialCommentMutations.addComment(null, { input: { ...place, body: 'Hi', ...more } }, world.as(name));
    const { uuid } = await send(world.log, 'stranger');
    await expect(world.read(world.video, 'follower')).resolves.toEqual(['Hi']);
    await expect(edit(uuid, 'stranger')).resolves.toMatchObject({ body: 'Changed' });

    const rules = refusedWith('CLIMB_VIDEO_RULES');
    await expect(send(world.video, 'stranger')).rejects.toMatchObject(rules);
    // On www this is a reply on the log like any other. It goes to the video with its comment, so it is refused.
    const onVideo = await world.giveComment(world.video, 'member', 'on the video');
    await expect(send(world.log, 'stranger', { parentCommentUuid: onVideo.uuid })).rejects.toMatchObject(rules);
    // And under a video the rules come first, also for a reply that goes to the log.
    await expect(send(world.video, 'stranger', { parentCommentUuid: uuid })).rejects.toMatchObject(rules);
    await acceptRules(world.people.stranger, CLIMB_VIDEO_RULES_VERSION);
    await expect(send(world.video, 'stranger', { parentCommentUuid: uuid })).resolves.toMatchObject(world.log);

    await stop('stranger');
    await expect(send(world.log, 'stranger')).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_POSTING_STOPPED'));
    await expect(edit(uuid, 'stranger')).rejects.toMatchObject(refusedWith('CLIMB_VIDEO_POSTING_STOPPED'));
  });

  it('says that there is no such log, and nothing about rules, to whoever can’t read it', async () => {
    await world.setAudience(world.tickUuid, 'only_me');
    await db.delete(schema.climbVideoRulesAcceptances);
    await stop('stranger');
    await expect(world.comment(world.log, 'follower', 'Hi')).rejects.toThrow('Content not available');
    await expect(world.comment(world.log, 'stranger', 'Hi')).rejects.toThrow('Content not available');
  });

  it('waits for a log that is being deleted, and leaves no comment behind', async () => {
    const isWaiting = sql`SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%for key share%'`;
    const isIt = eq(schema.boardseshTicks.uuid, world.tickUuid);
    let refused: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      await tx.select().from(schema.boardseshTicks).where(isIt).for('update');
      // Every check passes, because the log is still there for everybody else.
      refused = expect(world.comment(world.log, 'stranger', 'Hi')).rejects.toThrow('Content not available');
      await vi.waitFor(async () => expect([...(await db.execute(isWaiting))]).toHaveLength(1), { timeout: 5000 });
      await tx.delete(schema.boardseshTicks).where(isIt);
    });
    await refused;
    await expect(db.select().from(comments).where(eq(comments.entityId, world.tickUuid))).resolves.toEqual([]);
  });
});

describe('taking a comment off', () => {
  const remove = (commentUuid: string, name: Name) =>
    climbVideoMutations.removeCommentFromClimbVideo(null, { commentUuid }, world.as(name));

  it('works for the climber at both ends, and for nobody else', async () => {
    const [onLog, onVideo] = [
      await world.comment(world.log, 'stranger', 'on the log'),
      await world.comment(world.video, 'stranger', 'on the video'),
    ];
    for (const { uuid } of [onLog, onVideo]) {
      for (const name of ['follower', 'setter', 'stranger'] as const) {
        await expect(remove(uuid, name)).rejects.toMatchObject(refusedWith('NOT_FOUND'));
      }
      await expect(remove(uuid, 'owner')).resolves.toBe(true);
    }
    await expect(world.read(world.log, 'stranger')).resolves.toEqual([]);
  });

  it('works on a log without a video, with everything switched off, and not on somebody else’s log', async () => {
    const [mine, theirs] = [
      { ...world.log, entityId: await world.addLog(world.on) },
      { ...world.log, entityId: await world.addLog(world.on, { userId: world.people.setter }) },
    ];
    const onMine = await world.comment(mine, 'stranger', 'Hi');
    const onTheirs = await world.comment(theirs, 'stranger', 'Hi');
    vi.stubEnv('HOSTED_BETA_ENABLED', 'false');
    await expect(remove(onMine.uuid, 'owner')).resolves.toBe(true);
    await expect(remove(onTheirs.uuid, 'owner')).rejects.toMatchObject(refusedWith('NOT_FOUND'));
  });
});

describe('live', () => {
  it('goes to whoever has that end open, and ends when the log is closed to them', async () => {
    const live = socialCommentSubscriptions.commentUpdates.subscribe(null, world.log, world.as('stranger'));
    const next = live.next();
    // The subscription looks whether they may read it before it listens.
    await vi.waitFor(
      async () => {
        await world.comment(world.log, 'follower', 'first');
        await expect(
          Promise.race([next, new Promise((late) => setTimeout(late, 200, 'nothing yet'))]),
        ).resolves.toMatchObject({ value: { commentUpdates: { __typename: 'CommentAdded' } } });
      },
      { timeout: 5000 },
    );
    const after = live.next();
    await world.setAudience(world.tickUuid, 'only_me');
    await world.comment(world.log, 'owner', 'for me');
    await expect(after).resolves.toMatchObject({ done: true });
  });

  it.each(['log', 'video'] as const)('never starts on the %s of a log that they can’t read', async (end) => {
    await world.setAudience(world.tickUuid, 'followers');
    const live = socialCommentSubscriptions.commentUpdates.subscribe(null, world[end], world.as('stranger'));
    await expect(live.next()).resolves.toMatchObject({ done: true });
  });
});
