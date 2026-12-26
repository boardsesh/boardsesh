import { randomUUID } from 'node:crypto';
import * as schema from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import type { PostClimbVideoInput } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { climbVideoMutations, climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { tickMutations } from '../../graphql/resolvers/ticks/mutations';
import { acceptRules } from '../../services/hosted-beta/rules';
import { PART_BYTES } from '../../services/hosted-beta/worker';
import { climbVideoLogs } from './climb-video-logs';
import { climbVideoReviewWorld } from './climb-video-review-world';
import { climbVideoSight } from './climb-video-sight';
import { viewer } from './climb-video-world';

type On = { boardName: string; climbUuid: string };

/** `climbVideoReviewWorld` for a climber who may post, with logs to put the videos on. */
export async function climbVideoLogWorld() {
  const world = await climbVideoReviewWorld();
  const climber = viewer(world.people.owner) as ConnectionContext;
  await acceptRules(world.people.owner, CLIMB_VIDEO_RULES_VERSION);

  const input = (change: Partial<PostClimbVideoInput> = {}): PostClimbVideoInput => {
    const file = { angle: 40, isMirror: false, bytes: PART_BYTES + 1, muted: false };
    return { ...world.on, id: randomUUID(), ...file, ...change };
  };
  /** Posts one, and gives back its id. */
  async function post(change: Partial<PostClimbVideoInput> = {}) {
    const video = input(change);
    await climbVideoMutations.postClimbVideo(null, { input: video }, climber);
    return video.id;
  }
  const setLog = (id: string, tickUuid: string, ctx = climber) =>
    climbVideoMutations.setClimbVideoLog(null, { id, tickUuid }, ctx);
  const deleteLog = (uuid: string, withVideos?: boolean | null) =>
    tickMutations.deleteTick(null, { uuid, withVideos }, climber);
  const logSeenBy = async (id: string, ctx: ConnectionContext = climber) =>
    (await climbVideoQueries.climbVideo(null, { id }, ctx))?.logUuid;

  /** The climb went into another one. Both uuids mean the climb that is left. */
  async function mergeInto(kept: On, { boardName: boardType, climbUuid: aliasUuid }: On) {
    const alias = { boardType, aliasUuid, canonicalUuid: kept.climbUuid, source: 'test' };
    await db.insert(schema.boardClimbAliases).values(alias);
  }

  return {
    ...world,
    ...climbVideoLogs(world),
    ...climbVideoSight(world),
    climber,
    input,
    post,
    setLog,
    deleteLog,
    logSeenBy,
    mergeInto,
  };
}

export type ClimbVideoLogWorld = Awaited<ReturnType<typeof climbVideoLogWorld>>;

/** What makes two logs of one climb twins. The sync wrote both, and the logbook shows the one with 'a'. */
export const twin = (first: 'a' | 'b' | 'c', climbedAt: string, key: string) => ({
  origin: 'aurora_pull' as const,
  auroraId: first + '-' + key,
  climbedAt,
});
