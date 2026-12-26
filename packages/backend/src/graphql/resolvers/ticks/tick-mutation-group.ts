import { and, eq, inArray, sql } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm/alias';
import { GraphQLError } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import { isDirectAuroraTwin, isRealAuroraPullRow, notAuroraTwinDuplicate } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { lockTicksForLiveMutation } from './tick-mutation-concurrency';

const auroraMutationTwin = aliasedTable(dbSchema.boardseshTicks, 'aurora_mutation_twin');

export type TickMutationTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const NOT_FOUND = 'TICK_NOT_FOUND';
const tickNotFound = () => new GraphQLError('Tick not found', { extensions: { code: NOT_FOUND } });

export const isTickNotFound = (error: unknown) => error instanceof GraphQLError && error.extensions.code === NOT_FOUND;

/**
 * Resolve the exact rows an authenticated tick mutation may affect.
 *
 * Lock order is global and shared by update/delete: per-user advisory lock,
 * addressed row, then direct twins ordered by UUID. The target expands only
 * when it is the currently visible, real Aurora-pull survivor. Hidden/stale
 * UUIDs and every non-Aurora origin deliberately retain single-row semantics.
 * A group is also refused when its pairwise witnesses would join two different
 * real Kilter ids through a NULL-link hub: those are distinct upstream facts.
 */
export async function selectTickMutationGroupForUpdate(
  tx: TickMutationTransaction,
  uuid: string,
  userId: string,
  action: 'update' | 'delete',
): Promise<dbSchema.BoardseshTick[]> {
  const [targetResult] = await tx
    .select({
      tick: dbSchema.boardseshTicks,
      isVisible: sql<boolean>`${notAuroraTwinDuplicate(dbSchema.boardseshTicks)}`,
      isRealAuroraPull: sql<boolean>`${isRealAuroraPullRow(dbSchema.boardseshTicks)}`,
    })
    .from(dbSchema.boardseshTicks)
    .where(eq(dbSchema.boardseshTicks.uuid, uuid))
    .for('update');

  if (!targetResult) {
    throw tickNotFound();
  }
  if (targetResult.tick.userId !== userId) {
    const message = action === 'delete' ? 'You can only delete your own ticks' : 'Not authorized to update this tick';
    throw new GraphQLError(message, { extensions: { code: 'FORBIDDEN' } });
  }

  if (!targetResult.isVisible || !targetResult.isRealAuroraPull) {
    return [targetResult.tick];
  }

  // Directional and pairwise on purpose: the addressed target must itself be
  // the smaller witness for every member. Never walk through a middle row.
  const directTwins = await tx
    .select({ tick: auroraMutationTwin })
    .from(auroraMutationTwin)
    .innerJoin(dbSchema.boardseshTicks, eq(dbSchema.boardseshTicks.uuid, uuid))
    .where(isDirectAuroraTwin(dbSchema.boardseshTicks, auroraMutationTwin))
    .orderBy(auroraMutationTwin.uuid)
    .for('update');

  return tickMutationGroup(
    targetResult.tick,
    directTwins.map((row) => row.tick),
  );
}

export async function selectTickMutationGroupSnapshot(
  tx: TickMutationTransaction,
  uuid: string,
  userId: string,
): Promise<dbSchema.BoardseshTick[]> {
  const [targetResult] = await tx
    .select({
      tick: dbSchema.boardseshTicks,
      isVisible: sql<boolean>`${notAuroraTwinDuplicate(dbSchema.boardseshTicks)}`,
      isRealAuroraPull: sql<boolean>`${isRealAuroraPullRow(dbSchema.boardseshTicks)}`,
    })
    .from(dbSchema.boardseshTicks)
    .where(eq(dbSchema.boardseshTicks.uuid, uuid))
    .limit(1);

  if (!targetResult) {
    throw tickNotFound();
  }
  if (targetResult.tick.userId !== userId) {
    throw new GraphQLError('Not authorized to update this tick', { extensions: { code: 'FORBIDDEN' } });
  }
  if (!targetResult.isVisible || !targetResult.isRealAuroraPull) {
    return [targetResult.tick];
  }

  const directTwins = await tx
    .select({ tick: auroraMutationTwin })
    .from(auroraMutationTwin)
    .innerJoin(dbSchema.boardseshTicks, eq(dbSchema.boardseshTicks.uuid, uuid))
    .where(isDirectAuroraTwin(dbSchema.boardseshTicks, auroraMutationTwin))
    .orderBy(auroraMutationTwin.uuid);

  return tickMutationGroup(
    targetResult.tick,
    directTwins.map((row) => row.tick),
  );
}

/**
 * The uuids that `deleteTick` would delete for each of these logs of this climber, for the
 * ones where that is more than the log itself. One query however many there are.
 */
export async function findTickMutationTwins(uuids: string[], userId: string): Promise<Map<string, string[]>> {
  const target = dbSchema.boardseshTicks;
  const pairs = await db
    .select({
      target: { uuid: target.uuid, kilterId: target.kilterId },
      twin: { uuid: auroraMutationTwin.uuid, kilterId: auroraMutationTwin.kilterId },
    })
    .from(target)
    // Only a real Aurora log has one, see `isDirectAuroraTwin`.
    .innerJoin(auroraMutationTwin, isDirectAuroraTwin(target, auroraMutationTwin))
    .where(and(inArray(target.uuid, uuids), eq(target.userId, userId), notAuroraTwinDuplicate()));
  return new Map(
    pairs.map(({ target: { uuid }, target: tick }) => {
      const twins = pairs.filter((pair) => pair.target.uuid === uuid).map((pair) => pair.twin);
      return [uuid, tickMutationGroup(tick, twins).map((member) => member.uuid)];
    }),
  );
}

function tickMutationGroup<Tick extends Pick<dbSchema.BoardseshTick, 'kilterId'>>(
  targetTick: Tick,
  directTwins: Tick[],
): Tick[] {
  const mutationGroup = [targetTick, ...directTwins];
  const kilterIds = new Set(mutationGroup.flatMap((tick) => (tick.kilterId ? [tick.kilterId] : [])));

  // `isDirectAuroraTwin` intentionally permits one NULL Kilter link. That is
  // safe pairwise, but a NULL target can individually witness two different
  // real links. Do not turn that V shape into one mutable logical ascent.
  if (kilterIds.size > 1) {
    return [targetTick];
  }

  return mutationGroup;
}

/**
 * The logs that share one audience with this one: when Aurora gave us a send twice, both
 * of them, as `updateTick` changes both. Also for the one that the logbook hides, which a
 * climb video can be on. Empty when it is a log by itself, or not one of this climber.
 *
 * It holds them, so call it before anything else is locked. Only a pair costs the lock on
 * the climber's logbook.
 */
export async function holdTwinLogs(tx: TickMutationTransaction, uuid: string, userId: string): Promise<string[]> {
  const asked = aliasedTable(dbSchema.boardseshTicks, 'asked_tick');
  const [own] = await tx
    .select({ isPulled: sql<boolean>`${isRealAuroraPullRow(asked)}` })
    .from(asked)
    .where(and(eq(asked.uuid, uuid), eq(asked.userId, userId)));
  if (!own?.isPulled) {
    return [];
  }
  const [shown] = await tx
    .select({ uuid: dbSchema.boardseshTicks.uuid })
    .from(dbSchema.boardseshTicks)
    .innerJoin(asked, eq(asked.uuid, uuid))
    .where(and(isDirectAuroraTwin(dbSchema.boardseshTicks, asked), notAuroraTwinDuplicate()))
    .orderBy(dbSchema.boardseshTicks.auroraId)
    .limit(1);
  const target = shown?.uuid ?? uuid;
  const isPair = (group: dbSchema.BoardseshTick[]) => group.length > 1 && group.some((tick) => tick.uuid === uuid);
  if (!isPair(await selectTickMutationGroupSnapshot(tx, target, userId))) {
    return [];
  }
  await lockTicksForLiveMutation(tx, userId);
  const held = await selectTickMutationGroupForUpdate(tx, target, userId, 'update');
  return isPair(held) ? held.map((tick) => tick.uuid) : [];
}
