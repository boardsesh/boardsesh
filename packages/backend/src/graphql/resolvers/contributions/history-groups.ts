import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  CONTRIBUTION_KIND_FAMILIES,
  LIVE_CONTRIBUTION_KINDS,
  type LiveContributionKind,
} from '@boardsesh/contribution-points';
import { climbReferenceReadableCondition } from '@boardsesh/db/queries';
import { contributionPoints, contributionTickFacts } from '@boardsesh/db/schema';
import type {
  ContributionHistoryGroup,
  ContributionHistoryPeriodKind,
  ContributionHistoryReason,
  ContributionKindGroup,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { KIND_GROUP_ORDER, type HistoryCursor, type MonthWindow } from './history-cursor';

/**
 * The history groups of one UTC month, grouped in SQL by the same rules as
 * `buildHistoryGroups` in @boardsesh/contribution-points (history-model.ts):
 *
 * - a group is (period, climb, kind group, live or taken back, shown reason);
 *   the period is the UTC day of the server `earned_at`, the ISO week's Monday
 *   for active weeks, the UTC month for referral groups; first sends,
 *   strength and ratings of one period share a group across climbs, setting
 *   and beta group per climb;
 * - `superseded` rows never show; the live row that replaced them does;
 * - the shown reason collapses another climber's choice to `sendRemoved`
 *   (`historyReasonFor`), so the stored reason never leaves the server;
 * - a climb is named only through `climbReferenceReadableCondition` for the
 *   viewer, and spray climbs never (none earn, and wall access is not checked
 *   here); every unreadable climb of a period and kind shares one "A climb" group;
 * - referral groups show only above the 5-signup display floor.
 *
 * Groups are ordered by the month of their period first, so a page reads one
 * month's rows at a time through the `(user_id, earned_at)` index and never
 * the whole ledger. An active week's period (its Monday) can fall in the month
 * before the row was earned, so a month's read reaches up to a week past its
 * end on `earned_at` and keeps the rows whose period is in the month.
 *
 * Only the viewer's rows are read, and no column naming another climber
 * (`actor_id`, `tick_uuid`, `source_id`) leaves these queries: `source_id` is
 * only counted and its angle suffix parsed for rating rows.
 */

/** The history model's kind group of every live kind. */
const KIND_GROUP_OF = {
  climb_participation: 'activeWeek',
  climb_first_send: 'firstSends',
  climb_strength: 'strength',
  help_rating_quality: 'ratingQuality',
  help_rating_quality_scarce: 'ratingQuality',
  help_rating_grade: 'ratingGrade',
  help_rating_grade_scarce: 'ratingGrade',
  help_beta_first: 'betaFirst',
  help_beta_wanted: 'betaWanted',
  help_beta_alternative: 'betaAlternative',
  setting_early: 'settingEarly',
  setting_later: 'settingLater',
  community_referral_activation: 'referralActivation',
  community_referral_retention: 'referralRetention',
} as const satisfies Record<LiveContributionKind, ContributionKindGroup>;

const REFERRAL_KINDS: readonly LiveContributionKind[] = CONTRIBUTION_KIND_FAMILIES.referral;
const WEEK_KINDS = LIVE_CONTRIBUTION_KINDS.filter((kind) => KIND_GROUP_OF[kind] === 'activeWeek');
/** Kinds the earner caused themselves: their own climbing, ratings and beta. */
const OWN_ACTION_KINDS: readonly LiveContributionKind[] = [
  ...CONTRIBUTION_KIND_FAMILIES.climbing,
  ...CONTRIBUTION_KIND_FAMILIES.rating,
  ...CONTRIBUTION_KIND_FAMILIES.beta,
];
/** Kinds that group per climb. Every other kind's groups span climbs. */
const PER_CLIMB_KINDS: readonly LiveContributionKind[] = [
  ...CONTRIBUTION_KIND_FAMILIES.beta,
  ...CONTRIBUTION_KIND_FAMILIES.setting,
];
const RATING_KINDS: readonly LiveContributionKind[] = CONTRIBUTION_KIND_FAMILIES.rating;

/** An active week's period may start up to six days before the row was earned. */
const PERIOD_LEAD = sql`interval '7 days'`;

/** A code constant as an SQL string literal; refuses anything but letters and underscores. */
function codeLiteral(value: string): SQL {
  if (!/^[A-Za-z_]+$/.test(value)) {
    throw new Error(`contribution history: not a code literal: ${value}`);
  }
  return sql.raw(`'${value}'`);
}

const isKindIn = (kinds: readonly LiveContributionKind[]) => inArray(contributionPoints.kind, [...kinds]);

const kindGroupExpression = sql<ContributionKindGroup>`(CASE ${contributionPoints.kind} ${sql.join(
  LIVE_CONTRIBUTION_KINDS.map((kind) => sql`WHEN ${codeLiteral(kind)} THEN ${codeLiteral(KIND_GROUP_OF[kind])}`),
  sql` `,
)} END)`;

const kindOrderExpression = sql<number>`(CASE ${contributionPoints.kind} ${sql.join(
  LIVE_CONTRIBUTION_KINDS.map(
    (kind) => sql`WHEN ${codeLiteral(kind)} THEN ${sql.raw(String(KIND_GROUP_ORDER.indexOf(KIND_GROUP_OF[kind])))}`,
  ),
  sql` `,
)} END)`;

const isOwnAction = isKindIn(OWN_ACTION_KINDS);
const isReferral = isKindIn(REFERRAL_KINDS);
const isWeek = isKindIn(WEEK_KINDS);

/** `historyReasonFor` in SQL. Null for a live row. */
const reasonExpression = sql<ContributionHistoryReason | null>`CASE
  WHEN ${contributionPoints.revokedAt} IS NULL THEN NULL
  WHEN ${isReferral} THEN 'inviteRemoved'
  WHEN ${contributionPoints.revokeReason} = 'send_removed' THEN 'sendRemoved'
  WHEN ${contributionPoints.revokeReason} = 'send_deleted' THEN CASE WHEN ${isOwnAction} THEN 'sendDeleted' ELSE 'sendRemoved' END
  WHEN ${contributionPoints.revokeReason} = 'send_private' THEN CASE WHEN ${isOwnAction} THEN 'sendPrivate' ELSE 'sendRemoved' END
  WHEN ${contributionPoints.revokeReason} = 'climb_hidden' THEN 'climbHidden'
  WHEN ${contributionPoints.revokeReason} = 'climb_draft' THEN 'climbDraft'
  WHEN ${contributionPoints.revokeReason} = 'video_removed' THEN CASE WHEN ${isOwnAction} THEN 'videoRemoved' ELSE 'corrected' END
  ELSE 'corrected' END`;

/** When the row's period starts: the ISO week's Monday (UTC) for an active week, else the earned instant. */
const periodStart = sql`(CASE WHEN ${isWeek} THEN date_trunc('week', ${contributionPoints.earnedAt}, 'UTC')
  ELSE ${contributionPoints.earnedAt} END)`;
const periodStartUtc = sql`(${periodStart} AT TIME ZONE 'UTC')`;

/**
 * The row's angle: a rating row's from its `board:climb:angle` source; any
 * other live row's from its tick's fact. A taken-back row's send may be
 * private now, so it shows none.
 */
const angleExpression = sql<number | null>`CASE
  WHEN ${contributionPoints.sourceType} = 'climb_angle' AND ${contributionPoints.sourceId} ~ ':-?[0-9]{1,4}$'
    THEN substring(${contributionPoints.sourceId} from ':(-?[0-9]{1,4})$')::int
  WHEN ${contributionPoints.revokedAt} IS NULL THEN ${contributionTickFacts.angle}
  END`;

const timestamp = (instant: Date) => sql`${instant.toISOString()}::timestamptz`;

/** The viewer's rows the history shows, optionally only those whose period starts in `[from, before)`. */
function visibleRowsCondition(
  viewerId: string,
  showReferrals: boolean,
  range: { from?: Date; before?: Date | null },
): SQL | undefined {
  const shownKinds = LIVE_CONTRIBUTION_KINDS.filter((kind) => showReferrals || !REFERRAL_KINDS.includes(kind));
  return and(
    eq(contributionPoints.userId, viewerId),
    or(isNull(contributionPoints.revokeReason), ne(contributionPoints.revokeReason, 'superseded')),
    inArray(contributionPoints.kind, shownKinds),
    // A period starts at or before its row's `earned_at` and less than a week before it.
    range.from ? gte(contributionPoints.earnedAt, range.from) : undefined,
    range.from ? sql`${periodStart} >= ${timestamp(range.from)}` : undefined,
    range.before ? sql`${contributionPoints.earnedAt} < ${timestamp(range.before)} + ${PERIOD_LEAD}` : undefined,
    range.before ? sql`${periodStart} < ${timestamp(range.before)}` : undefined,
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
      period: sql<string>`CASE WHEN ${isReferral} THEN to_char(${periodStartUtc}, 'YYYY-MM')
        ELSE to_char(${periodStartUtc}, 'YYYY-MM-DD') END`.as('period'),
      periodKind: sql<ContributionHistoryPeriodKind>`CASE WHEN ${isReferral} THEN 'month'
        WHEN ${isWeek} THEN 'week' ELSE 'day' END`.as('period_kind'),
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
      monthKey:
        sql<number>`(-(EXTRACT(YEAR FROM ${periodStartUtc}) * 12 + EXTRACT(MONTH FROM ${periodStartUtc})))::int`.as(
          'month_key',
        ),
      monthGroup: sql<number>`CASE WHEN ${isReferral} THEN 1 ELSE 0 END`.as('month_group'),
      dayKey: sql<number>`CASE WHEN ${isReferral} THEN 0
        ELSE -((${periodStartUtc})::date - DATE '1970-01-01') END`.as('day_key'),
      kindOrder: kindOrderExpression.as('kind_order'),
      climbKey: sql<string>`CASE
        WHEN ${isKindIn(PER_CLIMB_KINDS)} THEN CASE WHEN ${readable} THEN ${climbKey} ELSE 'unreadable' END
        ELSE '*' END`.as('climb_key'),
      countsClimbs: sql<boolean>`${isKindIn(RATING_KINDS)}`.as('counts_climbs'),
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

/** The first `limit` groups whose period is in one UTC month, after the cursor, in page order. */
export async function readMonthGroups(request: MonthGroupsRequest): Promise<GroupRow[]> {
  const rows = historyRows(request.viewerId, request.showReferrals, request.window);
  const climbCount = sql<number>`COUNT(DISTINCT ${rows.rowClimbKey})::int`;
  const singleReadableClimb = sql`(${climbCount} = 1 AND ${rows.climbKey} <> 'unreadable' AND bool_or(${rows.readable}))`;
  const groups = await db
    .select({
      period: rows.period,
      periodKind: rows.periodKind,
      kind: rows.kindGroup,
      revoked: rows.revoked,
      revokeReason: rows.reason,
      points: sql<number>`SUM(${rows.points})::int`,
      count: sql<number>`(CASE WHEN ${rows.countsClimbs} THEN ${climbCount} ELSE COUNT(DISTINCT ${rows.sourceId}) END)::int`,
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
      rows.periodKind,
      rows.kindGroup,
      rows.countsClimbs,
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
 * The newest month (`YYYY-MM`) holding the period of a row the history
 * shows, before `before` when given; null when there is none.
 *
 * Two probes down the `(user_id, earned_at)` index: the newest row whose
 * period starts before `before`, then the latest period among the rows earned
 * in the week up to it. An active week's period can be up to six days older
 * than its row, so the newest row need not hold the newest period, but no row
 * earned more than a week before it can hold a newer one.
 */
export async function newestVisibleMonth(
  viewerId: string,
  showReferrals: boolean,
  before: Date | null,
): Promise<string | null> {
  const shown = visibleRowsCondition(viewerId, showReferrals, { before });
  const newestEarnedAt = db
    .select({ earnedAt: contributionPoints.earnedAt })
    .from(contributionPoints)
    .where(shown)
    .orderBy(desc(contributionPoints.earnedAt))
    .limit(1);
  const [newest] = await db
    .select({ month: sql<string | null>`to_char(MAX(${periodStartUtc}), 'YYYY-MM')` })
    .from(contributionPoints)
    .where(
      and(
        shown,
        sql`${contributionPoints.earnedAt} >= (${newestEarnedAt}) - ${PERIOD_LEAD}`,
        sql`${contributionPoints.earnedAt} <= (${newestEarnedAt})`,
      ),
    );
  return newest?.month ?? null;
}
