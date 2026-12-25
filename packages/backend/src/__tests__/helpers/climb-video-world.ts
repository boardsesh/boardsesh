import { randomInt, randomUUID } from 'node:crypto';
import { vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../db/client';

export const videoOrigin = 'https://video.example';

/** Posting and watching switched on for everybody. Undo it with `vi.unstubAllEnvs()`. */
export function switchVideosOn() {
  vi.stubEnv('HOSTED_BETA_ENABLED', 'true');
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching');
  vi.stubEnv('HOSTED_BETA_WORKER_URL', videoOrigin);
  vi.stubEnv('HOSTED_BETA_SERVICE_TOKEN', 'service-token'.repeat(3));
  vi.stubEnv('HOSTED_BETA_PLAYBACK_KEY', 'playback-key'.repeat(3));
}

export const viewer = (userId: string) => ({ userId, isAuthenticated: true, connectionId: userId });
export const signedOut = () => ({ isAuthenticated: false, connectionId: randomUUID() });

type Video = typeof schema.hostedBetaVideos.$inferInsert;
type Climb = Partial<typeof schema.boardClimbs.$inferInsert>;

/**
 * A climber with a video, everybody who could want to see it, a climb on a
 * catalogue board and one on a private spray wall. `setter` made both climbs and
 * owns the wall.
 */
export async function climbVideoWorld() {
  const people = {
    owner: randomUUID(),
    setter: randomUUID(),
    stranger: randomUUID(),
    follower: randomUUID(),
    pending: randomUUID(),
    member: randomUUID(),
    /** Follows the climber and may see the wall. */
    insider: randomUUID(),
  };
  const { owner, setter, follower, pending, member, insider } = people;
  const wall = randomUUID();
  const layoutId = randomInt(1_000_000, 2_000_000_000);
  await db
    .insert(schema.users)
    .values(Object.entries(people).map(([name, id]) => ({ id, name, email: id + '@example.test' })));
  await db.insert(schema.userFollows).values([follower, insider].map((id) => ({ followerId: id, followingId: owner })));
  await db.insert(schema.userFollowRequests).values({ requesterId: pending, recipientId: owner });
  await db.insert(schema.userBoards).values({
    uuid: wall,
    slug: wall,
    ownerId: setter,
    boardType: 'spray',
    layoutId,
    sizeId: layoutId,
    setIds: '1',
    name: 'Garage wall',
    isPublic: false,
  });
  await db.insert(schema.sprayWalls).values({ boardUuid: wall, layoutId });
  await db
    .insert(schema.resourcePrivacy)
    .values({ kind: 'board', resourceId: wall, ownerId: setter, audience: 'invite_only' });
  await letOnWall([member, insider]);

  function letOnWall(userIds: string[]) {
    return db
      .insert(schema.resourceGrants)
      .values(
        userIds.map((userId) => ({ kind: 'board' as const, resourceId: wall, userId, status: 'approved' as const })),
      );
  }

  async function addClimb(change: Climb = {}) {
    const uuid = randomUUID();
    const boardType = change.boardType ?? 'kilter';
    const name = 'Climb ' + uuid;
    const climb = { layoutId: 1, userId: setter, isDraft: false, isListed: true, ...change, uuid, boardType, name };
    await db.insert(schema.boardClimbs).values(climb);
    return { boardName: boardType, climbUuid: uuid };
  }

  async function addVideo(on: { boardName: string; climbUuid: string }, change: Partial<Video> = {}) {
    const id = randomUUID();
    const files = { generation: randomUUID(), width: 1080, height: 1920, durationMs: 9000, hasAudio: true };
    const clip = { angle: 40, isMirror: false, bytes: 1, muted: false, trimStartMs: 0 };
    const row = {
      ...on,
      ...clip,
      ...files,
      userId: owner,
      status: 'READY' as const,
      postedAt: new Date(),
      ...change,
      id,
    };
    await db.insert(schema.hostedBetaVideos).values(row);
    return id;
  }

  return { people, wall, addClimb, addVideo, letOnWall, onWall: { boardType: 'spray', layoutId } };
}

export type ClimbVideoWorld = Awaited<ReturnType<typeof climbVideoWorld>>;
