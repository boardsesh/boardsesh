import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { OWN_SEND_KINDS, SETTING_SEND_KINDS } from '@boardsesh/contribution-points';
import { climbReferenceReadableCondition } from '@boardsesh/db/queries';
import { contributionPoints, contributionTickFacts } from '@boardsesh/db/schema';
import type {
  ContributionHistoryGroup,
  ContributionHistoryReason,
  ContributionKindGroup,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import type { HistoryCursor, MonthWindow } from './history-cursor';

/**
 * The history groups of one UTC month, grouped in SQL by the same rules as
 * `buildHistoryGroups` in @boardsesh/contribution-points (history-model.ts):
 *
 * - a group is (period, climb, kind group, live or taken back, shown reason);
 *   the period is the UTC day of the server `earned_at`, the UTC month for
 *   referral groups; ratings of one day share a group across climbs;
 * - `superseded` rows never show; the live row that replaced them does;
 * - the shown reason collapses another climber's choice to `sendRemoved`
 *   (`historyReasonFor`), so the stored reason never leaves the server;
 * - a climb is named only through `climbReferenceReadableCondition` for the
 *   viewer, and spray climbs never (none earn, and wall access is not checked
 *   here); every unreadable climb of a day and kind shares one "A climb" group;
 * - referral groups show only above the 5-signup floor.
 *
 * Groups are ordered month first, so a page reads one month's rows at a time
 * through the `(user_id, earned_at)` index and never the whole ledger.
 *
 * Only the viewer's rows are read, and no column naming another climber
 * (`actor_id`, `tick_uuid`, `source_id`) leaves these queries: `source_id` is
 * only counted and its angle suffix parsed for rating rows.
 */

const kindGroupExpression = sql<ContributionKindGroup>`CASE
  WHEN ${inArray(contributionPoints.kind, [...SETTING_SEND_KINDS])} THEN 'sends'
  WHEN ${contributionPoints.kind} = 'help_first_beta' THEN 'firstBeta'
  WHEN ${inArray(contributionPoints.kind, ['help_rating', 'help_rating_scarce'])} THEN 'ratings'
  ELSE 'referral' END`;

const isOwnSend = inArray(contributionPoints.kind, [...OWN_SEND_KINDS]);

/** `historyReasonFor` in SQL. Null for a live row. */
const reasonExpression = sql<ContributionHistoryReason | null>`CASE
  WHEN ${contributionPoints.revokedAt} IS NULL THEN NULL
  WHEN ${contributionPoints.kind} = 'community_referral' THEN 'inviteRemoved'
  WHEN ${contributionPoints.revokeReason} = 'send_removed' THEN 'sendRemoved'
  WHEN ${contributionPoints.revokeReason} = 'send_deleted' THEN CASE WHEN ${isOwnSend} THEN 'sendDeleted' ELSE 'sendRemoved' END
  WHEN ${contributionPoints.revokeReason} = 'send_private' THEN CASE WHEN ${isOwnSend} THEN 'sendPrivate' ELSE 'sendRemoved' END
  WHEN ${contributionPoints.revokeReason} = 'climb_hidden' THEN 'climbHidden'
  WHEN ${contributionPoints.revokeReason} = 'climb_draft' THEN 'climbDraft'
  WHEN ${contributionPoints.revokeReason} = 'video_removed' THEN CASE WHEN ${isOwnSend} THEN 'videoRemoved' ELSE 'corrected' END
  ELSE 'corrected' END`;

const earnedAtUtc = sql`(${contributionPoints.earnedAt} AT TIME ZONE 'UTC')`;
const isReferral = sql`${contributionPoints.kind} = 'community_referral'`;

/**
 * The row's angle: a rating row's from its `board:climb:angle` source; any
 * other live row's from its send's fact. A taken-back row's send may be
 * private now, so it shows none.
 */
const angleExpression = sql<number | null>`CASE
  WHEN ${contributionPoints.sourceType} = 'climb_angle' AND ${contributionPoints.sourceId} ~ ':-?[0-9]{1,4}$'
    THEN substring(${contributionPoints.sourceId} from ':(-?[0-9]{1,4})$')::int
  WHEN ${contributionPoints.revokedAt} IS NULL THEN ${contributionTickFacts.angle}
  END`;

/** The viewer's rows the history shows, optionally only those in `[from, before)`. */
function visibleRowsCondition(
  viewerId: string,
  showReferrals: boolean,
  range: { from?: Date; before?: Date | null },
): SQL | undefined {
  return and(
    eq(contributionPoints.userId, viewerId),
    or(isNull(contributionPoints.revokeReason), ne(contributionPoints.revokeReason, 'superseded')),
    inArray(contributionPoints.kind, [
      ...SETTING_SEND_KINDS,
      ...OWN_SEND_KINDS,
      ...(showReferrals ? ['community_referral'] : []),
    ]),
    range.from ? gte(contributionPoints.earnedAt, range.from) : undefined,
    range.before ? lt(contributionPoints.earnedAt, range.before) : undefined,
  );
}

/**
 * Whether the viewer may read each climb the window's rows name, asked once
 * per climb rather than once per row. Spray climbs are left out, so they read
 * as unreadable.
 */
function windowClimbs(viewerId: string, inWindow: SQL | undefined) {
  const climbKeys = db
    .selectDistinct({ boardType: contributionPoints.boardType, climbUuid: contributionPoints.climbUuid })
    .from(contributionPoints)
    .where(
      and(
        inWindow,
        isNotNull(contributionPoints.boardType),
        isNotNull(contributionPoints.climbUuid),
        ne(contributionPoints.boardType, 'spray'),
      ),
    )
    .as('window_climb_keys');
  // Explicit qualifiers: the check is a correlated EXISTS over a table with
  // the same column names, and Drizzle strips qualifiers in a one-table SELECT.
  const readable = climbReferenceReadableCondition(
    { boardType: sql`window_climb_keys.board_type`, climbUuid: sql`window_climb_keys.climb_uuid` },
    viewerId,
  );
  return db
    .select({
      boardType: climbKeys.boardType,
      climbUuid: climbKeys.climbUuid,
      readable: sql<boolean>`${readable}`.as('readable'),
    })
    .from(climbKeys)
    .as('window_climbs');
}

function historyRows(viewerId: string, showReferrals: boolean, window: MonthWindow) {
  const inWindow = visibleRowsCondition(viewerId, showReferrals, { from: window.start, before: window.end });
  const climbs = windowClimbs(viewerId, inWindow);
  const readable = sql<boolean>`COALESCE(${climbs.readable}, false)`;
  const climbKey = sql`${contributionPoints.boardType} || ':' || ${contributionPoints.climbUuid}`;
  return db
    .select({
      period: sql<string>`CASE WHEN ${isReferral} THEN to_char(${earnedAtUtc}, 'YYYY-MM')
        ELSE to_char(${earnedAtUtc}, 'YYYY-MM-DD') END`.as('period'),
      kindGroup: kindGroupExpression.as('kind_group'),
      reason: reasonExpression.as('reason'),
      revoked: sql<boolean>`${contributionPoints.revokedAt} IS NOT NULL`.as('revoked'),
      sourceId: contributionPoints.sourceId,
      points: contributionPoints.points,
      boardType: contributionPoints.boardType,
      climbUuid: contributionPoints.climbUuid,
      rowClimbKey: climbKey.as('row_climb_key'),
      angle: angleExpression.as('angle'),
      readable: readable.as('readable'),
      monthKey: sql<number>`(-(EXTRACT(YEAR FROM ${earnedAtUtc}) * 12 + EXTRACT(MONTH FROM ${earnedAtUtc})))::int`.as(
        'month_key',
      ),
      monthGroup: sql<number>`CASE WHEN ${isReferral} THEN 1 ELSE 0 END`.as('month_group'),
      dayKey: sql<number>`CASE WHEN ${isReferral} THEN 0
        ELSE -((${earnedAtUtc})::date - DATE '1970-01-01') END`.as('day_key'),
      kindOrder: sql<number>`CASE
        WHEN ${inArray(contributionPoints.kind, [...SETTING_SEND_KINDS])} THEN 0
        WHEN ${contributionPoints.kind} = 'help_first_beta' THEN 1
        WHEN ${inArray(contributionPoints.kind, ['help_rating', 'help_rating_scarce'])} THEN 2
        ELSE 3 END`.as('kind_order'),
      climbKey: sql<string>`CASE
        WHEN ${inArray(contributionPoints.kind, [...SETTING_SEND_KINDS, 'help_first_beta'])}
          THEN CASE WHEN ${readable} THEN ${climbKey} ELSE 'unreadable' END
        ELSE '*' END`.as('climb_key'),
      revokedKey: sql<number>`CASE WHEN ${contributionPoints.revokedAt} IS NULL THEN 0 ELSE 1 END`.as('revoked_key'),
      reasonKey: sql<string>`COALESCE(${reasonExpression}, '')`.as('reason_key'),
    })
    .from(contributionPoints)
    .leftJoin(
      climbs,
      and(eq(climbs.boardType, contributionPoints.boardType), eq(climbs.climbUuid, contributionPoints.climbUuid)),
    )
    .leftJoin(contributionTickFacts, eq(contributionTickFacts.tickUuid, contributionPoints.tickUuid))
    .where(inWindow)
    .as('history_rows');
}

type HistoryRows = ReturnType<typeof historyRows>;

function cursorCondition(rows: HistoryRows, cursor: HistoryCursor): SQL {
  return sql`(${rows.monthKey}, ${rows.monthGroup}, ${rows.dayKey}, ${rows.kindOrder},
    ${rows.climbKey} COLLATE "C", ${rows.revokedKey}, ${rows.reasonKey} COLLATE "C")
    > (${cursor.monthKey}, ${cursor.monthGroup}, ${cursor.dayKey}, ${cursor.kindOrder},
    ${cursor.climbKey}::text COLLATE "C", ${cursor.revokedKey}, ${cursor.reasonKey}::text COLLATE "C")`;
}

export type GroupRow = Omit<ContributionHistoryGroup, 'climb'> & {
  climbBoardType: string | null;
  climbUuid: string | null;
  cursor: HistoryCursor;
};

export type MonthGroupsRequest = {
  viewerId: string;
  showReferrals: boolean;
  window: MonthWindow;
  /** Only groups after this one, in the cursor's month. */
  after: HistoryCursor | null;
  limit: number;
};

/** The first `limit` groups of one UTC month after the cursor, in page order. */
export async function readMonthGroups(request: MonthGroupsRequest): Promise<GroupRow[]> {
  const rows = historyRows(request.viewerId, request.showReferrals, request.window);
  const climbCount = sql<number>`COUNT(DISTINCT ${rows.rowClimbKey})::int`;
  const singleReadableClimb = sql`(${climbCount} = 1 AND ${rows.climbKey} <> 'unreadable' AND bool_or(${rows.readable}))`;
  const groups = await db
    .select({
      period: rows.period,
      kind: rows.kindGroup,
      revoked: rows.revoked,
      revokeReason: rows.reason,
      points: sql<number>`SUM(${rows.points})::int`,
      count: sql<number>`(CASE WHEN ${rows.kindGroup} = 'ratings' THEN ${climbCount} ELSE COUNT(DISTINCT ${rows.sourceId}) END)::int`,
      climbBoardType: sql<
        string | null
      >`CASE WHEN ${singleReadableClimb} THEN MIN(${rows.boardType}) FILTER (WHERE ${rows.rowClimbKey} IS NOT NULL) END`,
      climbUuid: sql<
        string | null
      >`CASE WHEN ${singleReadableClimb} THEN MIN(${rows.climbUuid}) FILTER (WHERE ${rows.rowClimbKey} IS NOT NULL) END`,
      unreadableClimb: sql<boolean>`(${rows.climbKey} = 'unreadable' OR (${climbCount} = 1 AND NOT bool_or(${rows.readable})))`,
      boardType: sql<
        string | null
      >`CASE WHEN bool_and(${rows.boardType} IS NOT NULL) AND MIN(${rows.boardType}) = MAX(${rows.boardType}) THEN MIN(${rows.boardType}) END`,
      angle: sql<
        number | null
      >`CASE WHEN bool_and(${rows.angle} IS NOT NULL) AND MIN(${rows.angle}) = MAX(${rows.angle}) THEN MIN(${rows.angle}) END`,
      monthKey: rows.monthKey,
      monthGroup: rows.monthGroup,
      dayKey: rows.dayKey,
      kindOrder: rows.kindOrder,
      climbKey: rows.climbKey,
      revokedKey: rows.revokedKey,
      reasonKey: rows.reasonKey,
    })
    .from(rows)
    .where(request.after ? cursorCondition(rows, request.after) : undefined)
    .groupBy(
      rows.period,
      rows.kindGroup,
      rows.revoked,
      rows.reason,
      rows.monthKey,
      rows.monthGroup,
      rows.dayKey,
      rows.kindOrder,
      rows.climbKey,
      rows.revokedKey,
      rows.reasonKey,
    )
    .orderBy(
      rows.monthKey,
      rows.monthGroup,
      rows.dayKey,
      rows.kindOrder,
      sql`${rows.climbKey} COLLATE "C"`,
      rows.revokedKey,
      sql`${rows.reasonKey} COLLATE "C"`,
    )
    .limit(request.limit);
  return groups.map(({ monthKey, monthGroup, dayKey, kindOrder, climbKey, revokedKey, reasonKey, ...group }) => ({
    ...group,
    cursor: { monthKey, monthGroup, dayKey, kindOrder, climbKey, revokedKey, reasonKey },
  }));
}

/**
 * The newest `earned_at` of a row the history shows, before `before` when
 * given: one probe down the `(user_id, earned_at)` index that names the next
 * month with groups, skipping empty months. Null when there is none.
 */
export async function newestVisibleEarnedAt(
  viewerId: string,
  showReferrals: boolean,
  before: Date | null,
): Promise<Date | null> {
  const [newest] = await db
    .select({ earnedAt: contributionPoints.earnedAt })
    .from(contributionPoints)
    .where(visibleRowsCondition(viewerId, showReferrals, { before }))
    .orderBy(desc(contributionPoints.earnedAt))
    .limit(1);
  return newest?.earnedAt ?? null;
}
