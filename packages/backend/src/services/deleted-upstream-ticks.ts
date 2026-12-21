import { and, eq, inArray } from 'drizzle-orm';
import {
  auroraCredentials,
  boardseshTicks,
  userDeletedUpstreamTicks,
  type BoardseshTick,
  type UpstreamTickSource,
} from '@boardsesh/db/schema';
import type { db } from '../db/client';
import { lockTicksForLiveMutation } from '../graphql/resolvers/ticks/tick-mutation-concurrency';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * deleteTick has already locked the climber and the full logical ascent.
 * A native or file-imported tick can since have gained a real provider ID.
 * Never infer an upstream identity from the climb, angle or time.
 */
export async function rememberDeletedLogs(tx: Transaction, userId: string, ticks: readonly BoardseshTick[]) {
  const [target] = ticks;
  if (!target) {
    return;
  }
  const { boardType } = target;
  const upstreamSource: UpstreamTickSource = boardType === 'kilter' ? 'kilter' : 'aurora';
  const ids = new Set<string>();
  const detached = new Set<string>();
  for (const tick of ticks) {
    if (upstreamSource === 'kilter') {
      if (tick.kilterId) {
        ids.add(tick.kilterId);
      } else if (tick.kilterDetachedAt && tick.kilterDetachedId) {
        detached.add(tick.kilterDetachedId);
      }
    } else if (tick.auroraId && !tick.auroraId.startsWith('json-import-')) {
      ids.add(tick.auroraId);
    }
  }
  if (!ids.size && !detached.size) {
    return;
  }

  // Unlink leaves the ticks and their IDs intact. A delete after unlink
  // must not recreate a suppression for a future connection.
  const [link] = await tx
    .select({ id: auroraCredentials.id })
    .from(auroraCredentials)
    .where(and(eq(auroraCredentials.userId, userId), eq(auroraCredentials.boardType, boardType)));
  if (!link) {
    return;
  }

  if (detached.size) {
    // A replacement PUT with a changed angle or timestamp could have landed
    // on another tick. Deleting the old copy must leave that live link alone.
    const live = await tx
      .select({ id: boardseshTicks.kilterId })
      .from(boardseshTicks)
      .where(and(eq(boardseshTicks.userId, userId), inArray(boardseshTicks.kilterId, [...detached])));
    for (const { id } of live) {
      if (id) {
        detached.delete(id);
      }
    }
    for (const id of detached) {
      ids.add(id);
    }
  }

  if (ids.size) {
    await tx
      .insert(userDeletedUpstreamTicks)
      .values([...ids].map((upstreamId) => ({ userId, boardType, upstreamSource, upstreamId })))
      .onConflictDoNothing();
  }
}

/** First operation in unlink, before the provider control row and credential locks. */
export async function clearDeletedLogsForUnlink(tx: Transaction, userId: string, boardType: string) {
  await lockTicksForLiveMutation(tx, userId);
  await tx
    .delete(userDeletedUpstreamTicks)
    .where(and(eq(userDeletedUpstreamTicks.userId, userId), eq(userDeletedUpstreamTicks.boardType, boardType)));
}
