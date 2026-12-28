import { asc, eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { PostClimbVideoInput } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { climbVideoMutations, climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { runHostedBetaCleanup } from '../../services/hosted-beta/lifecycle';
import { climbVideoLogWorld } from './climb-video-log-world';
import { viewer } from './climb-video-world';
import { agreeToRules } from './video-comments';

type On = { boardName: string; climbUuid: string };

/** `climbVideoLogWorld` in which `owner` and `follower` follow each other, so either can film the other. */
export async function climbVideoFriendWorld() {
  const world = await climbVideoLogWorld();
  const { owner: filmer, follower: friend } = world.people;
  await agreeToRules(Object.values(world.people));
  await db.insert(schema.userFollows).values({ followerId: filmer, followingId: friend });
  const friendCtx = viewer(friend) as ConnectionContext;

  const send = (input: PostClimbVideoInput, ctx = world.climber) =>
    climbVideoMutations.postClimbVideo(null, { input }, ctx);
  /** Everything of it arrives, and the encoder is done. */
  async function finish(id: string) {
    const job = world.worker.jobs.get(id)!;
    for (let part = 1; part <= job.count; part += 1) {
      world.worker.land(id, part);
    }
    world.worker.ready(id);
    await runHostedBetaCleanup();
  }
  /** `owner` posts one of `follower`, and it waits for the yes. */
  async function filmed(on: On = world.on, change: Partial<PostClimbVideoInput> = {}) {
    const input = world.input({ ...on, forUserId: friend, ...change });
    await send(input);
    await finish(input.id);
    return input.id;
  }
  const approve = (id: string, answer: { tickUuid?: string; boardUuid?: string } = {}, ctx = friendCtx) =>
    climbVideoMutations.approveClimbVideo(null, { id, ...answer }, ctx);
  const decline = (id: string, ctx = friendCtx) => climbVideoMutations.declineClimbVideo(null, { id }, ctx);
  const cancel = (id: string, ctx = world.climber) => climbVideoMutations.deleteClimbVideo(null, { id }, ctx);
  const waitingFor = async (ctx = friendCtx) =>
    (await climbVideoQueries.climbVideosForMe(null, {}, ctx)).map(({ id }) => id);
  const noticesOf = async (userId: string) =>
    (
      await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.recipientId, userId))
        .orderBy(asc(schema.notifications.id))
    ).map(({ type, actorId, entityId }) => ({ type, actorId, entityId }));

  return { ...world, filmer, friend, friendCtx, send, finish, filmed, approve, decline, cancel, waitingFor, noticesOf };
}

export type ClimbVideoFriendWorld = Awaited<ReturnType<typeof climbVideoFriendWorld>>;
