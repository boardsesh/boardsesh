import { and, count, countDistinct, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { GraphQLError, type GraphQLResolveInfo } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import { getGradeLabel, sessionCoMemberCondition } from '@boardsesh/db/queries';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { ConnectionContext, LogbookSession } from '@boardsesh/shared-schema';
import { legacyChartsOpen } from '../../activity-quota';
import { db } from '../../../db/client';
import { boardIdentityVisibleCondition, userActivityVisibilityCondition } from '../../../services/privacy';
import { AscentFeedInputSchema } from '../../../validation/schemas';
import { commentPrivacyCondition, listedSessionCondition, tickPrivacyCondition } from '../shared/activity-privacy';
import { isFieldSelected, selectedFieldNames, selectedFieldNamesAt } from '../shared/selected-fields';
import { sprayTickVisibleSql } from '../shared/spray-tick-visibility';
import { consensusDifficultyExpr } from '../shared/sql-expressions';
import { hasOlderActivity } from '../ticks/guest-preview';
import { buildAscentClimbConditions, buildAscentTickConditions, tickQueries } from '../ticks/queries';

/*
 * The Logbook's session headers (epic #8761, docs/product/logbook-sessions.md).
 *
 * `userAscentsFeed` and `userGroupedAscentsFeed` stay paged by tick. This
 * module wraps both: after a page is built it gives each row its `sessionId`
 * and adds `sessions[]`, one summary per distinct session on the page. Six
 * batched reads per page, each an indexed `IN (…)` over the page's ids:
 *
 *   1. the page's ticks → their session ids;
 *   2. the gate: which of those sessions the viewer may see, with name, origin
 *      and lifecycle;
 *   3. (in parallel from here, only for sessions that passed) the climber's
 *      readable ticks, aggregated;
 *   4. how many climbers the viewer may see in each session;
 *   5. high-fives; 6. comments the viewer may read.
 *
 * Neither feed runs under `withSerialPlan` and these reads add no hash
 * aggregate over the table, so none is added here.
 *
 * A session id is its invite link (`ticks/queries.ts`, `userTicks`), so the
 * gate is the whole privacy rule: the climber reading their own logbook gets
 * every id; anyone else only a session `listedSessionCondition` lets them see
 * in a listing (public, they host it, or they joined it), and only when the
 * climber's account lets them see its activity (`canViewActivityIdentity`'s
 * rule), exactly as that climber's Sessions feed does. A row whose session
 * fails the gate gets `sessionId: null` and the page carries no summary for
 * it. `exportId` is never read.
 */

/** A client that selects none of the fields pays for none of the reads. */
function wantsSessions(info: GraphQLResolveInfo | undefined, itemsPath: readonly string[]): boolean {
  if (isFieldSelected(selectedFieldNames(info), 'sessions')) {
    return true;
  }
  const itemFields = selectedFieldNamesAt(info, itemsPath);
  return isFieldSelected(itemFields, 'sessionId') || isFieldSelected(itemFields, 'importedFrom');
}

/**
 * The service a tick came from, as the board type the Logbook names it by.
 * Aurora pulls and Aurora JSON exports carry the tick's own board type
 * (Kilter or Tension); a Kilter PowerSync pull is Kilter; a MoonBoard export
 * is MoonBoard. A tick logged in Boardsesh is not an import.
 */
function importedFromOf(origin: string, boardType: string): string | null {
  switch (origin) {
    case 'aurora_pull':
    case 'json_import':
      return boardType;
    case 'kilter_pull':
      return 'kilter';
    case 'moonboard_import':
      return 'moonboard';
    default:
      return null;
  }
}

/** Session privacy reads only a signed-in caller as a viewer, like the Sessions feed. */
function sessionViewerId(ctx: ConnectionContext | undefined): string | null {
  return ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
}

/** The feed's input with no filter set: the summaries ignore every filter. */
const UNFILTERED_FEED_INPUT = AscentFeedInputSchema.parse({});

const ticks = dbSchema.boardseshTicks;
const isSend = sql`${ticks.status} IN ('flash', 'send')`;
// The grade the Logbook row shows: the climber's own, else the consensus.
const effectiveDifficulty = sql`COALESCE(${ticks.difficulty}, ${consensusDifficultyExpr})`;
const isoTimestamp = (value: ReturnType<typeof sql>) => sql<string>`to_char(${value}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

type SessionWall = { boardName: string | null; boardType: string; layoutId: number | null };

/**
 * The session's distinct wall labels, derived exactly as the Logbook derives a
 * row's wall (`boardDisplayName ?? getLayoutDisplayName`), so one wall at two
 * angles is one label and the header and rows agree. Sorted for a stable order.
 */
function wallLabelsOf(walls: readonly SessionWall[]): string[] {
  const labels = new Set(walls.map((wall) => wall.boardName ?? getLayoutDisplayName(wall.boardType, wall.layoutId)));
  return Array.from(labels).sort((left, right) => left.localeCompare(right));
}

export type LogbookPageSessions = {
  /** Tick uuid → session id, only for rows whose session has a summary. */
  sessionIdByTickUuid: ReadonlyMap<string, string>;
  /** Tick uuid → the service it was imported from. Owner only; native ticks have no entry. */
  importedFromByTickUuid: ReadonlyMap<string, string>;
  /** Newest last tick first. */
  sessions: LogbookSession[];
};

/**
 * Session ids and summaries for one page of `climberUserId`'s logbook as
 * `viewerUserId` reads it. Counts cover the whole session, never the page or
 * the feed's filters, and only the climber's ticks the viewer may read.
 */
export async function loadLogbookPageSessions({
  climberUserId,
  viewerUserId,
  tickUuids,
}: {
  climberUserId: string;
  viewerUserId: string | null;
  tickUuids: readonly string[];
}): Promise<LogbookPageSessions> {
  if (tickUuids.length === 0) {
    return { sessionIdByTickUuid: new Map(), importedFromByTickUuid: new Map(), sessions: [] };
  }

  // 1. The page's ticks → session ids and provenance. Scoped to the climber: a
  //    uuid that is not theirs never lends this page a session.
  const isOwner = viewerUserId !== null && viewerUserId === climberUserId;
  const pageTickRows = await db
    .select({ uuid: ticks.uuid, sessionId: ticks.sessionId, origin: ticks.origin, boardType: ticks.boardType })
    .from(ticks)
    .where(and(inArray(ticks.uuid, Array.from(new Set(tickUuids))), eq(ticks.userId, climberUserId)));
  // Where a tick came from is the climber's own business: only their logbook
  // says which service imported it.
  const importedFromByTickUuid = new Map<string, string>();
  for (const row of isOwner ? pageTickRows : []) {
    const importedFrom = importedFromOf(row.origin, row.boardType);
    if (importedFrom) {
      importedFromByTickUuid.set(row.uuid, importedFrom);
    }
  }
  const empty: LogbookPageSessions = { sessionIdByTickUuid: new Map(), importedFromByTickUuid, sessions: [] };
  const tickSessionRows = pageTickRows.filter((row) => row.sessionId !== null);
  const candidateSessionIds = Array.from(new Set(tickSessionRows.map((row) => row.sessionId as string)));
  if (candidateSessionIds.length === 0) {
    return empty;
  }

  // 2. The gate, one statement for the page. Owner: every session. Anyone
  //    else: the listing rule, never the unlisted link, and the climber's
  //    account rule. A private account can make one tick public; that tick
  //    shows on its row, but it does not say which session the climber was in,
  //    as their Sessions feed (empty for this viewer) does not. Nothing below
  //    reads a session that did not pass it.
  const sessions = dbSchema.boardSessions;
  const sessionRows = await db
    .select({
      id: sessions.id,
      origin: sessions.origin,
      name: sessions.name,
      status: sessions.status,
      endedAt: sessions.endedAt,
      isPermanent: sessions.isPermanent,
      // Only the viewer's own logbook offers artwork. Reconciled ticks alone
      // don't grant membership. Resolve the whole page without per-row requests.
      canExport: isOwner
        ? sessionCoMemberCondition(sql`${climberUserId}::text`, sessions.id, viewerUserId)
        : sql<boolean>`false`,
      createdByUserId: sessions.createdByUserId,
    })
    .from(sessions)
    .where(
      and(
        inArray(sessions.id, candidateSessionIds),
        isOwner ? undefined : listedSessionCondition(sessions.id, viewerUserId),
        isOwner ? undefined : userActivityVisibilityCondition(sql`${climberUserId}::text`, viewerUserId),
      ),
    );
  if (sessionRows.length === 0) {
    return empty;
  }
  const visibleSessionIds = sessionRows.map((row) => row.id);

  const [aggregateRows, participantRows, upvoteRows, commentRows] = await Promise.all([
    aggregateClimberTicks(visibleSessionIds, climberUserId, viewerUserId),
    countVisibleParticipants(visibleSessionIds, viewerUserId),
    db
      .select({ sessionId: dbSchema.voteCounts.entityId, upvotes: dbSchema.voteCounts.upvotes })
      .from(dbSchema.voteCounts)
      .where(
        and(eq(dbSchema.voteCounts.entityType, 'session'), inArray(dbSchema.voteCounts.entityId, visibleSessionIds)),
      ),
    db
      .select({ sessionId: dbSchema.comments.entityId, commentCount: count() })
      .from(dbSchema.comments)
      .where(
        and(
          eq(dbSchema.comments.entityType, 'session'),
          inArray(dbSchema.comments.entityId, visibleSessionIds),
          isNull(dbSchema.comments.deletedAt),
          commentPrivacyCondition(viewerUserId),
        ),
      )
      .groupBy(dbSchema.comments.entityId),
  ]);
  const aggregateBySession = new Map(aggregateRows.map((row) => [row.sessionId as string, row]));
  const participantsBySession = new Map(participantRows.map((row) => [row.sessionId as string, row.participantCount]));
  const upvotesBySession = new Map(upvoteRows.map((row) => [row.sessionId, row.upvotes]));
  const commentsBySession = new Map(commentRows.map((row) => [row.sessionId, row.commentCount]));

  const summaries: LogbookSession[] = [];
  for (const session of sessionRows) {
    const aggregate = aggregateBySession.get(session.id);
    // No tick of the climber's the viewer may read: nothing to summarise, and
    // the row (if any) keeps no session either.
    if (!aggregate) {
      continue;
    }
    const durationMinutes =
      Math.round((Date.parse(aggregate.lastTickAt) - Date.parse(aggregate.firstTickAt)) / 60000) || null;
    const hardestDifficulty = aggregate.hardestDifficulty === null ? null : Number(aggregate.hardestDifficulty);
    summaries.push({
      sessionId: session.id,
      origin: session.origin,
      // Live only on the climber's own logbook: a started session not yet
      // ended. Legacy permanent sessions never end, so they are never live.
      isLive:
        isOwner &&
        session.origin === 'explicit' &&
        session.status !== 'ended' &&
        session.endedAt === null &&
        !session.isPermanent,
      // updateSession's rule: only the creator may rename or edit. An
      // inferred session is created for its climber.
      viewerCanEdit: viewerUserId !== null && session.createdByUserId === viewerUserId,
      viewerCanShareArtwork: session.canExport && (session.status === 'ended' || session.endedAt !== null),
      name: session.name,
      firstTickAt: aggregate.firstTickAt,
      lastTickAt: aggregate.lastTickAt,
      durationMinutes,
      boardTypes: aggregate.boardTypes ?? [],
      wallLabels: wallLabelsOf(aggregate.walls ?? []),
      participantCount: participantsBySession.get(session.id) ?? 1,
      climbCount: aggregate.climbCount,
      tickCount: aggregate.tickCount,
      totalSends: aggregate.totalSends,
      totalFlashes: aggregate.totalFlashes,
      hardestGrade:
        hardestDifficulty === null ? null : getGradeLabel(hardestDifficulty, aggregate.hardestBoardType) || null,
      hardestDifficulty,
      upvotes: upvotesBySession.get(session.id) ?? 0,
      commentCount: commentsBySession.get(session.id) ?? 0,
    });
  }
  summaries.sort(
    (left, right) => right.lastTickAt.localeCompare(left.lastTickAt) || right.sessionId.localeCompare(left.sessionId),
  );

  const summarisedIds = new Set(summaries.map((summary) => summary.sessionId));
  const sessionIdByTickUuid = new Map<string, string>();
  for (const row of tickSessionRows) {
    if (row.sessionId && summarisedIds.has(row.sessionId)) {
      sessionIdByTickUuid.set(row.uuid, row.sessionId);
    }
  }
  return { sessionIdByTickUuid, importedFromByTickUuid, sessions: summaries };
}

/**
 * 3. The climber's ticks in these sessions, through exactly the visibility the
 *    ascent feeds apply (`buildAscentTickConditions` + `buildAscentClimbConditions`
 *    with no filter): their author's audience, the climb's draft/listing rule,
 *    the spray wall rule, and Aurora twins counted once. Never another climber's.
 */
function aggregateClimberTicks(sessionIds: string[], climberUserId: string, viewerUserId: string | null) {
  return (
    db
      .select({
        sessionId: ticks.sessionId,
        firstTickAt: isoTimestamp(sql`min(${ticks.climbedAt})`),
        lastTickAt: isoTimestamp(sql`max(${ticks.climbedAt})`),
        tickCount: count(),
        totalSends: sql<number>`count(*) FILTER (WHERE ${isSend})`.mapWith(Number),
        totalFlashes: sql<number>`count(*) FILTER (WHERE ${ticks.status} = 'flash')`.mapWith(Number),
        // One per climb + angle + mirror: the header's "climbs", the same in both row modes.
        climbCount:
          sql<number>`count(DISTINCT (${ticks.climbUuid}, ${ticks.angle}, COALESCE(${ticks.isMirror}, false)))`.mapWith(
            Number,
          ),
        boardTypes: sql<string[] | null>`array_agg(DISTINCT ${ticks.boardType})`,
        // Each tick's wall as its row reads it: the board's name where the row may
        // name it (`boardDisplayName`), else the climb's layout. No angle.
        walls: sql<SessionWall[] | null>`jsonb_agg(DISTINCT jsonb_build_object(
          'boardName', CASE WHEN ${boardIdentityVisibleCondition(ticks.boardId, viewerUserId, ticks.userId)}
            THEN ${dbSchema.userBoards.name} END,
          'boardType', ${ticks.boardType},
          'layoutId', ${dbSchema.boardClimbs.layoutId}))`,
        hardestDifficulty: sql<number | null>`max(${effectiveDifficulty}) FILTER (WHERE ${isSend})`,
        // Labelled on its own board's scale (MoonBoard reads difficulties differently).
        hardestBoardType: sql<string | null>`(array_agg(${ticks.boardType} ORDER BY ${effectiveDifficulty} DESC)
        FILTER (WHERE ${isSend} AND ${effectiveDifficulty} IS NOT NULL))[1]`,
      })
      .from(ticks)
      .leftJoin(dbSchema.userBoards, eq(ticks.boardId, dbSchema.userBoards.id))
      // The same canonical-climb joins as the feeds, which their climb conditions read.
      .leftJoin(
        dbSchema.boardClimbAliases,
        and(
          eq(ticks.climbUuid, dbSchema.boardClimbAliases.aliasUuid),
          eq(ticks.boardType, dbSchema.boardClimbAliases.boardType),
        ),
      )
      .leftJoin(
        dbSchema.boardClimbs,
        and(
          sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${ticks.climbUuid}) = ${dbSchema.boardClimbs.uuid}`,
          eq(ticks.boardType, dbSchema.boardClimbs.boardType),
        ),
      )
      .leftJoin(
        dbSchema.boardClimbStats,
        and(
          sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${ticks.climbUuid}) = ${dbSchema.boardClimbStats.climbUuid}`,
          eq(ticks.boardType, dbSchema.boardClimbStats.boardType),
          eq(ticks.angle, dbSchema.boardClimbStats.angle),
        ),
      )
      .where(
        and(
          inArray(ticks.sessionId, sessionIds),
          ...buildAscentTickConditions(UNFILTERED_FEED_INPUT, climberUserId),
          ...buildAscentClimbConditions(UNFILTERED_FEED_INPUT, viewerUserId),
        ),
      )
      .groupBy(ticks.sessionId)
  );
}

/**
 * 4. Climbers in each session with a tick the viewer may see there: the
 *    candidate set the session card's participant list starts from
 *    (`tickPrivacyCondition` plus the spray wall rule). A count only;
 *    no crew tick reaches any total.
 */
function countVisibleParticipants(sessionIds: string[], viewerUserId: string | null) {
  const participantTick = alias(dbSchema.boardseshTicks, 't');
  return db
    .select({ sessionId: participantTick.sessionId, participantCount: countDistinct(participantTick.userId) })
    .from(participantTick)
    .where(
      and(
        inArray(participantTick.sessionId, sessionIds),
        tickPrivacyCondition(viewerUserId, participantTick),
        sprayTickVisibleSql('t', viewerUserId),
      ),
    )
    .groupBy(participantTick.sessionId);
}

type AscentsFeedArgs = Parameters<typeof tickQueries.userAscentsFeed>[1];
type GroupedAscentsFeedArgs = Parameters<typeof tickQueries.userGroupedAscentsFeed>[1];
type GroupWithItems = { items: Array<{ uuid: string }> };

/** A feed row with the two per-tick fields this module adds. */
function withPageSessionFields<T extends { uuid: string }>(item: T, pageSessions: LogbookPageSessions) {
  return {
    ...item,
    sessionId: pageSessions.sessionIdByTickUuid.get(item.uuid) ?? null,
    importedFrom: pageSessions.importedFromByTickUuid.get(item.uuid) ?? null,
  };
}

/**
 * Overrides the two ascent feeds in the resolver map (spread after
 * `tickQueries`). Rows and paging are untouched; only `sessionId` and
 * `sessions` are added.
 */
export const logbookSessionFeedQueries = {
  userAscentsFeed: async (
    parent: unknown,
    args: AscentsFeedArgs,
    ctx?: ConnectionContext,
    info?: GraphQLResolveInfo,
  ) => {
    const result = await tickQueries.userAscentsFeed(parent, args, ctx);
    const viewer = sessionViewerId(ctx);
    const requiresSignIn =
      !viewer &&
      !result.hasMore &&
      isFieldSelected(selectedFieldNames(info), 'requiresSignIn') &&
      (await hasOlderActivity(args.userId));
    const page = { ...result, requiresSignIn };
    if (!viewer || !wantsSessions(info, ['items'])) {
      return { ...page, sessions: [] };
    }
    const pageSessions = await loadLogbookPageSessions({
      climberUserId: args.userId,
      viewerUserId: sessionViewerId(ctx),
      tickUuids: page.items.map((item) => item.uuid),
    });
    return {
      ...page,
      items: page.items.map((item) => withPageSessionFields(item, pageSessions)),
      sessions: pageSessions.sessions,
    };
  },

  userGroupedAscentsFeed: async (
    parent: unknown,
    args: GroupedAscentsFeedArgs,
    ctx?: ConnectionContext,
    info?: GraphQLResolveInfo,
  ) => {
    const viewer = sessionViewerId(ctx);
    const canContinue = isFieldSelected(selectedFieldNames(info), 'nextGroupPage');
    // A deployed client advances by whole groups. Keep complete rows within
    // a finite allowance until it can continue in the middle of a group.
    let rowLimit = 100;
    if (!canContinue && viewer) {
      if (viewer === args.userId) {
        rowLimit = 2500;
      } else if (legacyChartsOpen()) {
        rowLimit = 1000;
      }
    }
    const result = await tickQueries.userGroupedAscentsFeed(parent, { ...args, rowLimit }, ctx);
    if (result.nextGroupPage && !canContinue) {
      // A client advancing by group count would silently skip the rest of a split group.
      throw new GraphQLError('Update to continue this logbook', { extensions: { code: 'UPDATE_REQUIRED' } });
    }
    const requiresSignIn =
      !viewer &&
      !result.hasMore &&
      isFieldSelected(selectedFieldNames(info), 'requiresSignIn') &&
      (await hasOlderActivity(args.userId));
    const page = { ...result, requiresSignIn };
    if (!viewer || !wantsSessions(info, ['groups', 'items'])) {
      return { ...page, sessions: [] };
    }
    const groups = page.groups as GroupWithItems[];
    const pageSessions = await loadLogbookPageSessions({
      climberUserId: args.userId,
      viewerUserId: sessionViewerId(ctx),
      tickUuids: groups.flatMap((group) => group.items.map((item) => item.uuid)),
    });
    return {
      ...page,
      groups: groups.map((group) => ({
        ...group,
        items: group.items.map((item) => withPageSessionFields(item, pageSessions)),
      })),
      sessions: pageSessions.sessions,
    };
  },
};
