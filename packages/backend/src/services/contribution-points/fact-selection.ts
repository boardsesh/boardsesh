/**
 * Which `boardsesh_ticks` rows the contribution worker copies, and how
 * (`science-alignment.md` 1.2-1.3):
 *
 * - **Facts** (`contribution_tick_facts`): every native tick of any status,
 *   attempts included (an active week counts them), never a Kilter-detached
 *   one (`users.sql:30,68`).
 * - **Blockers** (`contribution_send_blockers`, send-blockers.ts): imported
 *   flashes and sends that are not Kilter-detached. They never earn; an
 *   earlier one still makes a later native send "not first".
 *
 * Both resolve the logged climb to its canonical climb when they are written
 * (canonical-climb.ts). The naive UTC tick times are converted once with
 * `AT TIME ZONE 'UTC'`, never by an implicit cast in the session TimeZone.
 */
import { and, eq, inArray, isNull, ne, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { boardClimbs, boardseshTicks } from '@boardsesh/db/schema';
import type { ContentAudience } from '@boardsesh/contribution-points';
import { canonicalClimbSql } from './canonical-climb';

const ticks = boardseshTicks;

/** The tick statuses that can be a first send. */
export const SEND_STATUSES = ['flash', 'send'] as const;

/** A native tick of any status that is not Kilter-detached: a contribution fact. */
export function contributionFactFilter(): SQL | undefined {
  return and(eq(ticks.origin, 'native'), isNull(ticks.kilterDetachedAt));
}

/** An imported flash or send that is not Kilter-detached: it can block a native first send. */
export function sendBlockerFilter(): SQL | undefined {
  return and(ne(ticks.origin, 'native'), inArray(ticks.status, [...SEND_STATUSES]), isNull(ticks.kilterDetachedAt));
}

/** The tick's canonical climb. */
export function tickCanonicalClimb(): SQL<string> {
  return canonicalClimbSql(ticks.boardType, ticks.climbUuid);
}

/** The naive UTC `created_at` / `climbed_at` of a tick as an instant. */
export function tickInstant(column: typeof ticks.createdAt | typeof ticks.climbedAt): SQL<Date> {
  return sql<Date>`${column} AT TIME ZONE 'UTC'`;
}

/** `layout_id` comes from the tick's own climb: join it with this. */
export function tickClimbJoin(): SQL | undefined {
  return and(eq(boardClimbs.uuid, ticks.climbUuid), eq(boardClimbs.boardType, ticks.boardType));
}

/**
 * A tick projected onto the fact columns, keyed as `contribution_tick_facts`
 * names them. The facts upsert inserts exactly this selection.
 */
export function tickFactSelection() {
  return {
    tickUuid: ticks.uuid,
    tickId: sql<number>`${ticks.id}`.as('tick_id'),
    userId: ticks.userId,
    boardType: ticks.boardType,
    layoutId: boardClimbs.layoutId,
    boardId: ticks.reportingBoardId,
    gymId: ticks.reportingGymId,
    climbUuid: ticks.climbUuid,
    canonicalClimbUuid: tickCanonicalClimb().as('canonical_climb_uuid'),
    angle: ticks.angle,
    status: ticks.status,
    quality: ticks.quality,
    difficulty: ticks.difficulty,
    opinionManaged: ticks.opinionManaged,
    createdAt: tickInstant(ticks.createdAt).as('created_at'),
    climbedAt: tickInstant(ticks.climbedAt).as('climbed_at'),
    timePrecision: ticks.reportingTimePrecision,
  };
}

/** A row with no privacy row, or one owned by someone else, reads as `public`. */
export function ownedAudience(
  privacyOwnerId: string | null,
  audience: ContentAudience | null,
  ownerId: string | null,
): ContentAudience {
  if (ownerId === null) {
    // `contentVisibilityCondition`: an ownerless item with any privacy row is a deny tombstone.
    return audience === null ? 'public' : 'only_me';
  }
  return privacyOwnerId === ownerId && audience !== null ? audience : 'public';
}

/**
 * Tick uuids in byte order (`COLLATE "C"`), the order JavaScript's default
 * sort gives, so a paged walk and an in-memory merge agree. The database
 * collation may order the dashes differently.
 */
export function inUuidOrder(column: AnyColumn): SQL {
  return sql`${column} collate "C"`;
}

/** The rows after a paged walk's cursor, in `inUuidOrder`. */
export function afterUuid(column: AnyColumn, cursor: string | null): SQL | undefined {
  return cursor === null ? undefined : sql`${column} collate "C" > ${cursor}`;
}
