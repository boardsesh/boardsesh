/**
 * Where the fact reader reads native sends from (#8409):
 *
 * - `contribution_tick_facts` (`factTableTicks`), the worker's narrow copy.
 *   Every incremental page and the rebuild's plan phase read it.
 * - `boardsesh_ticks` itself (`liveTicks`), filtered to native flashes and
 *   sends and shaped like a fact. The dry run reads it on the read-only
 *   standby, where the facts table may still be partial and can't be written.
 *   It is the "lean design" of plan 5.2 and goes through the tick table's own
 *   indexes: `(user_id, board_type)`, `(climb_uuid, board_type)` and `uuid`.
 *
 * Both join the tick's `content_privacy` row for its audience and return
 * times as instants: the facts store timestamptz, and the naive tick times are
 * read `AT TIME ZONE 'UTC'`, never by an implicit cast in the session TimeZone.
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { boardClimbs, boardseshTicks, contentPrivacy, contributionTickFacts } from '@boardsesh/db/schema';
import type { ContentAudience, TickFact, TickTimePrecision } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';

/** The columns a reader filters on, so one condition builder serves both sources. */
export type TickColumns = {
  tickUuid: AnyPgColumn;
  userId: AnyPgColumn;
  boardType: AnyPgColumn;
  climbUuid: AnyPgColumn;
  angle: AnyPgColumn;
  quality: AnyPgColumn;
};

export type TickSource = {
  columns: TickColumns;
  read(where: SQL | undefined): Promise<TickFact[]>;
};

export type TickSourceName = 'facts' | 'ticks';

const tickPrivacy = alias(contentPrivacy, 'contribution_tick_privacy');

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

type TickRow = Omit<TickFact, 'origin' | 'audience' | 'precision'> & {
  precision: TickTimePrecision | undefined;
  privacyOwnerId: string | null;
  audience: ContentAudience | null;
};

function toTickFact({ privacyOwnerId, audience, precision, ...tick }: TickRow): TickFact {
  return {
    ...tick,
    origin: 'native',
    precision: precision ?? null,
    audience: ownedAudience(privacyOwnerId, audience, tick.userId),
  };
}

export function factTableTicks(transaction: FeedTransaction): TickSource {
  const facts = contributionTickFacts;
  return {
    columns: facts,
    async read(where) {
      const rows = await transaction
        .select({
          tickUuid: facts.tickUuid,
          userId: facts.userId,
          boardType: facts.boardType,
          climbUuid: facts.climbUuid,
          layoutId: facts.layoutId,
          boardId: facts.boardId,
          gymId: facts.gymId,
          angle: facts.angle,
          status: facts.status,
          quality: facts.quality,
          createdAt: facts.createdAt,
          climbedAt: facts.climbedAt,
          precision: facts.timePrecision,
          privacyOwnerId: tickPrivacy.ownerId,
          audience: tickPrivacy.audience,
        })
        .from(facts)
        .leftJoin(tickPrivacy, and(eq(tickPrivacy.entityType, 'tick'), eq(tickPrivacy.entityId, facts.tickUuid)))
        .where(where);
      return rows.map(toTickFact);
    },
  };
}

/** The filter that makes a tick a fact: a native flash or send. */
export function nativeSendFilter(): SQL | undefined {
  return and(eq(boardseshTicks.origin, 'native'), inArray(boardseshTicks.status, ['flash', 'send']));
}

/**
 * A tick projected onto the fact columns, keyed as `contribution_tick_facts`
 * names them. The facts upsert (tick-facts.ts) inserts exactly this selection
 * and `liveTicks` reads it, so the dry run and the facts can't drift apart.
 * The naive UTC times are read `AT TIME ZONE 'UTC'`, and `layout_id` comes
 * from the climb: join it with `tickClimbJoin`.
 */
export function tickFactSelection() {
  const ticks = boardseshTicks;
  return {
    tickUuid: ticks.uuid,
    userId: ticks.userId,
    boardType: ticks.boardType,
    layoutId: boardClimbs.layoutId,
    boardId: ticks.reportingBoardId,
    gymId: ticks.reportingGymId,
    climbUuid: ticks.climbUuid,
    angle: ticks.angle,
    status: ticks.status,
    quality: ticks.quality,
    createdAt: sql<Date>`${ticks.createdAt} AT TIME ZONE 'UTC'`
      .mapWith(contributionTickFacts.createdAt)
      .as('created_at'),
    climbedAt: sql<Date>`${ticks.climbedAt} AT TIME ZONE 'UTC'`
      .mapWith(contributionTickFacts.climbedAt)
      .as('climbed_at'),
    timePrecision: ticks.reportingTimePrecision,
  };
}

/** The left join that gives `tickFactSelection` its climb's layout. */
export function tickClimbJoin(): SQL | undefined {
  return and(eq(boardClimbs.uuid, boardseshTicks.climbUuid), eq(boardClimbs.boardType, boardseshTicks.boardType));
}

export function liveTicks(transaction: FeedTransaction): TickSource {
  const ticks = boardseshTicks;
  return {
    columns: {
      tickUuid: ticks.uuid,
      userId: ticks.userId,
      boardType: ticks.boardType,
      climbUuid: ticks.climbUuid,
      angle: ticks.angle,
      quality: ticks.quality,
    },
    async read(where) {
      const { timePrecision, ...factColumns } = tickFactSelection();
      const rows = await transaction
        .select({
          ...factColumns,
          precision: timePrecision,
          privacyOwnerId: tickPrivacy.ownerId,
          audience: tickPrivacy.audience,
        })
        .from(ticks)
        .leftJoin(boardClimbs, tickClimbJoin())
        .leftJoin(tickPrivacy, and(eq(tickPrivacy.entityType, 'tick'), eq(tickPrivacy.entityId, ticks.uuid)))
        .where(and(nativeSendFilter(), where));
      return rows.map(toTickFact);
    },
  };
}

export function tickSource(transaction: FeedTransaction, name: TickSourceName): TickSource {
  return name === 'facts' ? factTableTicks(transaction) : liveTicks(transaction);
}
