/**
 * Keeps `contribution_tick_facts` in step with the ticks one page of
 * `logbook_changes` names (plan 5.4 step 2), and says which facts changed.
 *
 * - Each tick is re-read. A native flash or send is upserted: the naive UTC
 *   `created_at` and `climbed_at` are converted with `AT TIME ZONE 'UTC'`,
 *   `layout_id` comes from the climb, and `board_id` / `gym_id` from the
 *   tick's `reporting_board_id` / `reporting_gym_id`.
 * - A tick that is gone, or no longer a native flash or send, loses its fact.
 *   The old fact still names the climb, so its groups are replanned without it.
 * - A change that leaves every fact column alone (a comment edit, a session
 *   regroup) dirties nothing.
 */
import { and, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { boardBetaLinks, boardClimbs, boardseshTicks, contributionTickFacts } from '@boardsesh/db/schema';
import {
  parseBetaTimestamp,
  utcDay,
  type ContributionFactChange,
  type PosterDay,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbKeyOf, type ClimbRef } from './fact-reader';

type TickFactRow = typeof contributionTickFacts.$inferSelect;

const facts = contributionTickFacts;

/**
 * The columns a planner reads. A difference in any of them changes the ledger.
 * The upsert's SET list and its unchanged-row test are both built from this list.
 */
const FACT_COLUMNS = [
  'userId',
  'boardType',
  'layoutId',
  'boardId',
  'gymId',
  'climbUuid',
  'angle',
  'status',
  'quality',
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

function nativeSendCondition(tickUuids: readonly string[]) {
  return and(
    inArray(boardseshTicks.uuid, [...tickUuids]),
    eq(boardseshTicks.origin, 'native'),
    inArray(boardseshTicks.status, ['flash', 'send']),
  );
}

async function upsertFacts(transaction: FeedTransaction, tickUuids: readonly string[]): Promise<void> {
  const source = transaction
    .select({
      tickUuid: boardseshTicks.uuid,
      userId: boardseshTicks.userId,
      boardType: boardseshTicks.boardType,
      layoutId: boardClimbs.layoutId,
      boardId: boardseshTicks.reportingBoardId,
      gymId: boardseshTicks.reportingGymId,
      climbUuid: boardseshTicks.climbUuid,
      angle: boardseshTicks.angle,
      status: boardseshTicks.status,
      quality: boardseshTicks.quality,
      createdAt: sql<Date>`${boardseshTicks.createdAt} AT TIME ZONE 'UTC'`.as('created_at'),
      climbedAt: sql<Date>`${boardseshTicks.climbedAt} AT TIME ZONE 'UTC'`.as('climbed_at'),
      timePrecision: boardseshTicks.reportingTimePrecision,
    })
    .from(boardseshTicks)
    .leftJoin(
      boardClimbs,
      and(eq(boardClimbs.uuid, boardseshTicks.climbUuid), eq(boardClimbs.boardType, boardseshTicks.boardType)),
    )
    .where(nativeSendCondition(tickUuids));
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

/** Every poster with a dated beta row on the climbs: their first-beta daily cap can move. */
async function betaPosterDaysByClimb(
  transaction: FeedTransaction,
  climbs: readonly ClimbRef[],
): Promise<Map<string, PosterDay[]>> {
  const byClimb = new Map<string, PosterDay[]>();
  if (climbs.length === 0) {
    return byClimb;
  }
  const wanted = new Set(climbs.map(climbKeyOf));
  const rows = await transaction
    .select({
      boardType: boardBetaLinks.boardType,
      climbUuid: boardBetaLinks.climbUuid,
      userId: boardBetaLinks.createdByUserId,
      createdAt: boardBetaLinks.createdAt,
    })
    .from(boardBetaLinks)
    .where(
      and(
        inArray(boardBetaLinks.boardType, [...new Set(climbs.map((climb) => climb.boardType))]),
        inArray(boardBetaLinks.climbUuid, [...new Set(climbs.map((climb) => climb.climbUuid))]),
      ),
    );
  for (const row of rows) {
    const postedAt = parseBetaTimestamp(row.createdAt)?.at;
    if (!row.userId || !postedAt || !wanted.has(climbKeyOf(row))) {
      continue;
    }
    const key = climbKeyOf(row);
    byClimb.set(key, [...(byClimb.get(key) ?? []), { userId: row.userId, day: utcDay(postedAt) }]);
  }
  return byClimb;
}

/** Each fact as a tick change, with the beta posters on its climb the group DAG needs. */
export async function describeFactChanges(
  transaction: FeedTransaction,
  changedFacts: readonly TickFactRow[],
): Promise<ContributionFactChange[]> {
  const posterDays = await betaPosterDaysByClimb(transaction, changedFacts);
  return changedFacts.map((fact): ContributionFactChange => ({
    type: 'tick',
    userId: fact.userId,
    boardType: fact.boardType,
    climbUuid: fact.climbUuid,
    angle: fact.angle,
    createdAt: fact.createdAt,
    rated: fact.quality !== null,
    betaPosterDays: posterDays.get(climbKeyOf(fact)) ?? [],
  }));
}

function userIdsOf(removed: readonly TickFactRow[]): string[] {
  return [...new Set(removed.map((fact) => fact.userId))];
}

export type TickFactSync = {
  changes: ContributionFactChange[];
  /** Climbers whose facts were deleted: the tail checks whether their account is gone (closed-accounts.ts). */
  removedFactUserIds: string[];
};

/** Bring the facts of these ticks up to date and describe every fact that changed. */
export async function syncTickFacts(transaction: FeedTransaction, tickUuids: readonly string[]): Promise<TickFactSync> {
  if (tickUuids.length === 0) {
    return { changes: [], removedFactUserIds: [] };
  }
  const before = await readFacts(transaction, tickUuids);
  await upsertFacts(transaction, tickUuids);
  const liveSends = await transaction
    .select({ uuid: boardseshTicks.uuid })
    .from(boardseshTicks)
    .where(nativeSendCondition(tickUuids));
  const liveUuids = new Set(liveSends.map((tick) => tick.uuid));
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
  // Both sides of an edit: the old climb, angle or stars lose the send, the new ones gain it.
  const changedFacts = tickUuids.flatMap((tickUuid) => {
    const previous = before.get(tickUuid);
    const current = after.get(tickUuid);
    if (previous && current && sameFact(previous, current)) {
      return [];
    }
    return [previous, current].filter((fact): fact is TickFactRow => fact !== undefined);
  });
  return { changes: await describeFactChanges(transaction, changedFacts), removedFactUserIds: userIdsOf(removed) };
}
