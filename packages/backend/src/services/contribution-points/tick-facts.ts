/**
 * Keeps `contribution_tick_facts` and `contribution_send_blockers` in step
 * with the ticks one page names (`logbook_changes` rows and `canon:` re-syncs),
 * and says which facts changed.
 *
 * - Each tick is re-read. A native tick of any status that is not
 *   Kilter-detached is upserted through `tickFactSelection`, which resolves
 *   its canonical climb (fact-selection.ts).
 * - A tick that is gone, Kilter-detached or no longer native loses its fact.
 *   The old fact still names its climb, so its groups are replanned without it.
 * - Imported sends become or stop being blockers (send-blockers.ts), after the
 *   native facts, so a pair whose native send lands in this page counts.
 * - A change that leaves every fact column alone (a comment edit, a session
 *   regroup) dirties nothing.
 */
import { and, getTableColumns, inArray, sql } from 'drizzle-orm';
import { boardClimbs, boardseshTicks, contributionTickFacts } from '@boardsesh/db/schema';
import { type ContributionFactChange, type TickChangeSide } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbKeyOf, createFactReader } from './fact-reader';
import { contributionFactFilter, tickClimbJoin, tickFactSelection } from './fact-selection';
import { loadBlockersForNewPairs, newNativeSendPairs, syncSendBlockers } from './send-blockers';

export type TickFactRow = typeof contributionTickFacts.$inferSelect;

const facts = contributionTickFacts;

/**
 * The columns a planner reads. A difference in any of them changes the ledger.
 * The upsert's SET list and its unchanged-row test are both built from this list.
 */
const FACT_COLUMNS = [
  'tickId',
  'userId',
  'boardType',
  'layoutId',
  'boardId',
  'gymId',
  'climbUuid',
  'canonicalClimbUuid',
  'angle',
  'status',
  'quality',
  'difficulty',
  'opinionManaged',
  'createdAt',
  'climbedAt',
  'timePrecision',
] as const satisfies readonly (keyof TickFactRow)[];

const FACT_TABLE_COLUMNS = getTableColumns(facts);

/** `excluded.<column>` in the upsert: the value the re-read tick would write. */
function excludedValue(column: (typeof FACT_COLUMNS)[number]) {
  return sql`excluded.${sql.identifier(FACT_TABLE_COLUMNS[column].name)}`;
}

function sameFact(left: TickFactRow, right: TickFactRow): boolean {
  return FACT_COLUMNS.every((column) => {
    const leftValue = left[column];
    const rightValue = right[column];
    if (leftValue instanceof Date && rightValue instanceof Date) {
      return leftValue.getTime() === rightValue.getTime();
    }
    return leftValue === rightValue;
  });
}

async function readFacts(
  transaction: FeedTransaction,
  tickUuids: readonly string[],
): Promise<Map<string, TickFactRow>> {
  const rows = await transaction
    .select()
    .from(facts)
    .where(inArray(facts.tickUuid, [...tickUuids]));
  return new Map(rows.map((row) => [row.tickUuid, row]));
}

/** Upsert the fact of every listed tick that is a fact (fact-selection.ts). The rebuild's facts phase calls it too. */
export async function upsertTickFacts(transaction: FeedTransaction, tickUuids: readonly string[]): Promise<void> {
  const source = transaction
    .select(tickFactSelection())
    .from(boardseshTicks)
    .leftJoin(boardClimbs, tickClimbJoin())
    .where(and(inArray(boardseshTicks.uuid, [...tickUuids]), contributionFactFilter()));
  const storedValues = sql.join(
    FACT_COLUMNS.map((column) => facts[column]),
    sql`, `,
  );
  const incomingValues = sql.join(FACT_COLUMNS.map(excludedValue), sql`, `);
  await transaction
    .insert(facts)
    .select(source)
    .onConflictDoUpdate({
      target: facts.tickUuid,
      set: Object.fromEntries(FACT_COLUMNS.map((column) => [column, excludedValue(column)])),
      // An unchanged re-read writes nothing.
      setWhere: sql`(${storedValues}) IS DISTINCT FROM (${incomingValues})`,
    });
}

function changeSide(fact: TickFactRow): TickChangeSide {
  return {
    userId: fact.userId,
    boardType: fact.boardType,
    canonicalClimbUuid: fact.canonicalClimbUuid,
    angle: fact.angle,
    createdAt: fact.createdAt,
    climbedAt: fact.climbedAt,
    tickId: fact.tickId,
    rated: fact.quality !== null || fact.difficulty !== null,
  };
}

export type FactChange = { before: TickFactRow | null; after: TickFactRow | null };

/**
 * Each changed fact as a tick change, with the setter of its canonical climb.
 * A fact that moved to another canonical climb is two changes, one per climb,
 * so each side carries its own climb's setter.
 */
export async function describeFactChanges(
  transaction: FeedTransaction,
  changed: readonly FactChange[],
): Promise<ContributionFactChange[]> {
  const sides = changed.flatMap(({ before, after }) => [before, after]).filter((fact) => fact !== null);
  const climbs = await createFactReader(transaction).climbs(
    sides.map((fact) => ({ boardType: fact.boardType, climbUuid: fact.canonicalClimbUuid })),
  );
  const setterOf = (fact: TickFactRow) =>
    climbs.get(climbKeyOf({ boardType: fact.boardType, climbUuid: fact.canonicalClimbUuid }))?.setterId ?? null;
  return changed.flatMap(({ before, after }): ContributionFactChange[] => {
    const sameClimb =
      before !== null &&
      after !== null &&
      before.boardType === after.boardType &&
      before.canonicalClimbUuid === after.canonicalClimbUuid;
    if (sameClimb) {
      return [{ type: 'tick', before: changeSide(before), after: changeSide(after), setterId: setterOf(after) }];
    }
    return [
      ...(before
        ? [{ type: 'tick' as const, before: changeSide(before), after: null, setterId: setterOf(before) }]
        : []),
      ...(after ? [{ type: 'tick' as const, before: null, after: changeSide(after), setterId: setterOf(after) }] : []),
    ];
  });
}

export type TickFactSync = {
  changes: ContributionFactChange[];
  /** Expansion keys from imported sends that started or stopped blocking. */
  blockerGroupKeys: string[];
  /** Climbers whose facts were deleted: the tail checks whether their account is gone (closed-accounts.ts). */
  removedFactUserIds: string[];
};

/** Bring the facts and blockers of these ticks up to date and describe every fact that changed. */
export async function syncTickFacts(transaction: FeedTransaction, tickUuids: readonly string[]): Promise<TickFactSync> {
  if (tickUuids.length === 0) {
    return { changes: [], blockerGroupKeys: [], removedFactUserIds: [] };
  }
  const before = await readFacts(transaction, tickUuids);
  await upsertTickFacts(transaction, tickUuids);
  const live = await transaction
    .select({ uuid: boardseshTicks.uuid })
    .from(boardseshTicks)
    .where(and(inArray(boardseshTicks.uuid, [...tickUuids]), contributionFactFilter()));
  const liveUuids = new Set(live.map((tick) => tick.uuid));
  const removed = [...before.values()].filter((fact) => !liveUuids.has(fact.tickUuid));
  if (removed.length > 0) {
    await transaction.delete(facts).where(
      inArray(
        facts.tickUuid,
        removed.map((fact) => fact.tickUuid),
      ),
    );
  }
  const after = await readFacts(transaction, tickUuids);
  const changed = tickUuids.flatMap((tickUuid): FactChange[] => {
    const previous = before.get(tickUuid) ?? null;
    const current = after.get(tickUuid) ?? null;
    if ((previous && current && sameFact(previous, current)) || (!previous && !current)) {
      return [];
    }
    return [{ before: previous, after: current }];
  });
  // A pair's imports are copied when its first native send lands, before anything plans it.
  await loadBlockersForNewPairs(transaction, await newNativeSendPairs(transaction, changed, tickUuids));
  const blockerGroupKeys = await syncSendBlockers(transaction, tickUuids);
  return {
    changes: await describeFactChanges(transaction, changed),
    blockerGroupKeys,
    removedFactUserIds: [...new Set(removed.map((fact) => fact.userId))],
  };
}
