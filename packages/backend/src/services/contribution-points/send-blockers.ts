/**
 * Keeps `contribution_send_blockers`: the imported (non-native), not
 * Kilter-detached flashes and sends that can block a native first send
 * (`science-alignment.md` 1.3, 7.1). An import never earns and takes no setter
 * rank, so it matters only on a (climber, board, canonical climb) pair that
 * also has a native send fact. Only those pairs are copied:
 *
 * - when a native send fact first lands on a pair, the climbs that resolve to
 *   the pair's canonical climb are listed first (`climbMembers`), then only
 *   the climber's imports on those climbs are read and copied;
 * - when an import itself changes (a new import, a delete, a re-point, a
 *   detach), its row is rewritten and the `climber_climb` and `setter_climb`
 *   keys of its old and new climb are dirtied, because which send is first can
 *   move. A delete change carries only the tick, so the stored row is what
 *   names the old climb.
 *
 * An extra row is harmless (it blocks a pair where nothing earns), so the last
 * native send's delete may leave its blockers behind.
 *
 * Why members first (`science-alignment.md` 7.1, `EXPLAIN (ANALYZE, BUFFERS)`
 * on the replica, 22 Dec 2026, for the heaviest importer: 8,455 imported
 * Kilter sends, 12,952 ticks on the board). Reading every import of the
 * climber on the board uses `boardsesh_ticks_user_board_idx` and runs the
 * recursive alias walk once per row: 8,455 walks, 35,154 buffers (3,557 read
 * from disk), 1,971 ms. Listing the members takes 3 ms; the climber's imports
 * on them then come through `boardsesh_ticks_climb_idx` in 0.1 ms (29 index
 * rows, 31 buffers), and the walk runs only on those.
 */
import { and, inArray, notInArray, sql, type SQL } from 'drizzle-orm';
import { boardseshTicks, contributionSendBlockers, contributionTickFacts } from '@boardsesh/db/schema';
import { climberClimbGroupKey, setterClimbGroupKey } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbMembers } from './canonical-climb';
import { uniqueRefs } from './closures';
import { climberClimbKeyOf, climbKeyOf, unique, type ClimberClimbRef, type ClimbRef } from './fact-reader';
import { SEND_STATUSES, sendBlockerFilter, tickCanonicalClimb, tickInstant } from './fact-selection';
import type { FactChange, TickFactRow } from './tick-facts';

type BlockerRow = typeof contributionSendBlockers.$inferSelect;

const blockers = contributionSendBlockers;
const facts = contributionTickFacts;
const ticks = boardseshTicks;

function pairOf(row: { userId: string; boardType: string; canonicalClimbUuid: string }): ClimberClimbRef {
  return { userId: row.userId, boardType: row.boardType, climbUuid: row.canonicalClimbUuid };
}

function isNativeSend(fact: TickFactRow | null): fact is TickFactRow {
  return fact !== null && (SEND_STATUSES as readonly string[]).includes(fact.status);
}

/** Imported sends that may block, shaped as blocker rows, their canonical climb resolved. */
async function readImports(transaction: FeedTransaction, where: SQL | undefined): Promise<BlockerRow[]> {
  return transaction
    .select({
      tickUuid: ticks.uuid,
      tickId: sql<number>`${ticks.id}`.mapWith(Number),
      userId: ticks.userId,
      boardType: ticks.boardType,
      canonicalClimbUuid: tickCanonicalClimb(),
      climbedAt: tickInstant(ticks.climbedAt).mapWith(blockers.climbedAt),
    })
    .from(ticks)
    .where(and(where, sendBlockerFilter()));
}

/** The pairs among these with a native send fact, leaving out the listed ticks. */
async function pairsWithNativeSend(
  transaction: FeedTransaction,
  pairs: readonly ClimberClimbRef[],
  exceptTickUuids: readonly string[] = [],
): Promise<Set<string>> {
  if (pairs.length === 0) {
    return new Set();
  }
  const rows = await transaction
    .selectDistinct({ userId: facts.userId, boardType: facts.boardType, canonicalClimbUuid: facts.canonicalClimbUuid })
    .from(facts)
    .where(
      and(
        inArray(facts.userId, unique(pairs.map((pair) => pair.userId))),
        inArray(facts.boardType, unique(pairs.map((pair) => pair.boardType))),
        inArray(facts.canonicalClimbUuid, unique(pairs.map((pair) => pair.climbUuid))),
        inArray(facts.status, [...SEND_STATUSES]),
        exceptTickUuids.length > 0 ? notInArray(facts.tickUuid, [...exceptTickUuids]) : undefined,
      ),
    );
  return new Set(rows.map((row) => climberClimbKeyOf(pairOf(row))));
}

/** The pairs where a native send landed in this page and no other native send was already there. */
export async function newNativeSendPairs(
  transaction: FeedTransaction,
  changed: readonly FactChange[],
  pageTickUuids: readonly string[],
): Promise<ClimberClimbRef[]> {
  const landed = changed.flatMap(({ before, after }) => {
    if (!isNativeSend(after)) {
      return [];
    }
    const pair = pairOf(after);
    const samePairBefore = isNativeSend(before) && climberClimbKeyOf(pairOf(before)) === climberClimbKeyOf(pair);
    return samePairBefore ? [] : [pair];
  });
  const existing = await pairsWithNativeSend(transaction, landed, pageTickUuids);
  const fresh = new Map<string, ClimberClimbRef>();
  for (const pair of landed) {
    const key = climberClimbKeyOf(pair);
    if (!existing.has(key)) {
      fresh.set(key, pair);
    }
  }
  return [...fresh.values()];
}

async function upsertBlockers(transaction: FeedTransaction, rows: readonly BlockerRow[]): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await transaction
    .insert(blockers)
    .values([...rows])
    .onConflictDoUpdate({
      target: blockers.tickUuid,
      set: {
        tickId: sql`excluded.tick_id`,
        userId: sql`excluded.user_id`,
        boardType: sql`excluded.board_type`,
        canonicalClimbUuid: sql`excluded.canonical_climb_uuid`,
        climbedAt: sql`excluded.climbed_at`,
      },
    });
}

/** Copy every import on the pairs. The native send that landed already dirties the pair's groups. */
export async function loadBlockersForNewPairs(
  transaction: FeedTransaction,
  pairs: readonly ClimberClimbRef[],
): Promise<void> {
  if (pairs.length === 0) {
    return;
  }
  const wanted = new Set(pairs.map(climberClimbKeyOf));
  const members = await climbMembers(transaction, uniqueRefs<ClimbRef>(pairs, climbKeyOf));
  // The resolved canonical climb is checked below, so a member that resolves elsewhere is dropped there.
  const imports = await readImports(
    transaction,
    and(
      inArray(ticks.userId, unique(pairs.map((pair) => pair.userId))),
      inArray(ticks.boardType, unique(pairs.map((pair) => pair.boardType))),
      inArray(ticks.climbUuid, unique([...members.values()].flat())),
    ),
  );
  await upsertBlockers(
    transaction,
    imports.filter((row) => wanted.has(climberClimbKeyOf(pairOf(row)))),
  );
}

function sameBlocker(left: BlockerRow, right: BlockerRow): boolean {
  return (
    left.tickId === right.tickId &&
    climberClimbKeyOf(pairOf(left)) === climberClimbKeyOf(pairOf(right)) &&
    left.climbedAt.getTime() === right.climbedAt.getTime()
  );
}

function blockerGroupKeys(row: BlockerRow): string[] {
  return [
    climberClimbGroupKey(row.userId, row.boardType, row.canonicalClimbUuid),
    setterClimbGroupKey(row.boardType, row.canonicalClimbUuid),
  ];
}

/** Rewrite the blocker rows of these ticks and return the expansion keys of every row that changed. */
export async function syncSendBlockers(transaction: FeedTransaction, tickUuids: readonly string[]): Promise<string[]> {
  const stored = await transaction
    .select()
    .from(blockers)
    .where(inArray(blockers.tickUuid, [...tickUuids]));
  const imports = await readImports(transaction, inArray(ticks.uuid, [...tickUuids]));
  const withNativeSend = await pairsWithNativeSend(transaction, imports.map(pairOf));
  const desired = imports.filter((row) => withNativeSend.has(climberClimbKeyOf(pairOf(row))));
  const storedByUuid = new Map(stored.map((row) => [row.tickUuid, row]));
  const desiredByUuid = new Map(desired.map((row) => [row.tickUuid, row]));
  const groupKeys: string[] = [];
  for (const tickUuid of unique([...storedByUuid.keys(), ...desiredByUuid.keys()])) {
    const previous = storedByUuid.get(tickUuid);
    const current = desiredByUuid.get(tickUuid);
    if (previous && current && sameBlocker(previous, current)) {
      continue;
    }
    groupKeys.push(...[previous, current].flatMap((row) => (row ? blockerGroupKeys(row) : [])));
  }
  const gone = stored.filter((row) => !desiredByUuid.has(row.tickUuid)).map((row) => row.tickUuid);
  if (gone.length > 0) {
    await transaction.delete(blockers).where(inArray(blockers.tickUuid, gone));
  }
  await upsertBlockers(transaction, desired);
  return unique(groupKeys);
}

/** Every blocker of the closed accounts, removed with their facts. */
export async function removeBlockersOfUsers(transaction: FeedTransaction, userIds: readonly string[]): Promise<void> {
  if (userIds.length > 0) {
    await transaction.delete(blockers).where(inArray(blockers.userId, [...userIds]));
  }
}
