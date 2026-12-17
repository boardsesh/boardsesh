import {
  notAuroraTwinDuplicate,
  sessionCoMemberCondition,
  sprayReferenceVisibilityCondition,
} from '@boardsesh/db/queries';
import {
  boardClimbAliases,
  boardClimbStats,
  boardSessions,
  boardseshTicks as ticks,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import { tickTimeMs } from '@boardsesh/profile-stats';
import { and, count, eq, inArray, isNotNull, max, min, or, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { sessionTickVisibleCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { sprayTickClimbExistsCondition } from '../../graphql/resolvers/shared/spray-tick-visibility';
import { consensusDifficultyExpr } from '../../graphql/resolvers/shared/sql-expressions';
import { canonicalClimbUuid, climbAliasJoin } from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import { sessionVisibleUserIds } from '../board-session-privacy';
import { gradeBars } from './grades';
import type { ArtworkInput } from './input';
import type { ArtworkModel } from './model';

type SessionInput = Extract<ArtworkInput, { kind: 'session' }>;
export type SessionShareScope = 'personal' | 'crew' | 'both';

/** Check the canonical climb and the original reference, like the Logbook's sprayTickVisibleSql. */
function visibleSessionTick(viewerId: string | null) {
  return and(
    sessionTickVisibleCondition(viewerId),
    sprayReferenceVisibilityCondition({ boardType: ticks.boardType, climbUuid: ticks.climbUuid }, viewerId),
    sprayTickClimbExistsCondition(viewerId),
  )!;
}

function eligibleSessionTicks(sessionId: string, viewerId: string) {
  return and(
    eq(ticks.sessionId, sessionId),
    or(eq(boardSessions.status, 'ended'), isNotNull(boardSessions.endedAt)),
    // Both sides are the exporter. This tests their own unrevoked membership
    // and current access independently of who authored each eligible tick.
    sessionCoMemberCondition(sql`${viewerId}::text`, sql`${sessionId}::text`, viewerId),
    notAuroraTwinDuplicate(ticks),
    visibleSessionTick(viewerId),
  );
}

/** Only offer results the member can draw. A member who didn't log can still share the crew. */
export async function getSessionShareScope(
  sessionId: string,
  viewerId: string | null | undefined,
): Promise<SessionShareScope | null> {
  if (!viewerId) {
    return null;
  }
  const [scope] = await db
    .select({
      personal: sql<boolean | null>`bool_or(${ticks.userId} = ${viewerId})`,
      crew: sql<boolean | null>`bool_or(${ticks.userId} <> ${viewerId})`,
    })
    .from(ticks)
    .innerJoin(boardSessions, eq(boardSessions.id, ticks.sessionId))
    .where(eligibleSessionTicks(sessionId, viewerId));
  if (scope.personal) {
    return scope.crew ? 'both' : 'personal';
  }
  return scope.crew ? 'crew' : null;
}

/** Check the primary on every export. A link alone never makes someone a participant. */
function readSessionGroups({ id, crew }: SessionInput, viewerId: string) {
  const difficulty = sql<number | null>`COALESCE(${ticks.difficulty}, ${consensusDifficultyExpr})`;
  return db
    .select({
      userId: ticks.userId,
      boardType: ticks.boardType,
      difficulty,
      status: ticks.status,
      tickCount: count(),
      earliest: min(ticks.climbedAt),
      latest: max(ticks.climbedAt),
      // Never identify a member solely through ticks that only other members can see.
      hasPublicTick: crew ? sql<boolean>`bool_or(${visibleSessionTick(null)})` : sql<boolean>`false`,
    })
    .from(ticks)
    .innerJoin(boardSessions, eq(boardSessions.id, ticks.sessionId))
    .leftJoin(boardClimbAliases, climbAliasJoin)
    .leftJoin(
      boardClimbStats,
      and(
        eq(boardClimbStats.climbUuid, canonicalClimbUuid),
        eq(boardClimbStats.boardType, ticks.boardType),
        eq(boardClimbStats.angle, ticks.angle),
      ),
    )
    .where(and(eligibleSessionTicks(id, viewerId), crew ? undefined : eq(ticks.userId, viewerId)))
    .groupBy(ticks.userId, ticks.boardType, difficulty, ticks.status)
    .orderBy(ticks.userId);
}

/** Only a stranger's roster can supply a photo. Null slots draw a neutral silhouette. */
async function crewPhotos(sessionId: string, members: ReadonlyMap<string, boolean>) {
  const slots = [...members.keys()].slice(0, 6);
  const visible = await sessionVisibleUserIds(
    slots.filter((userId) => members.get(userId)),
    null,
    sessionId,
  );
  const profiles = visible.size
    ? await db
        .select({ id: users.id, photo: sql<string | null>`COALESCE(${userProfiles.avatarUrl}, ${users.image})` })
        .from(users)
        .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
        .where(inArray(users.id, [...visible]))
    : [];
  const photos = new Map(profiles.map(({ id, photo }) => [id, photo]));
  return { count: members.size, avatarUrls: slots.map((userId) => photos.get(userId) ?? null) };
}

export async function loadSession(input: SessionInput, viewerId: string): Promise<ArtworkModel | null> {
  const groups = await readSessionGroups(input, viewerId);
  if (!groups.length || (input.crew && !groups.some(({ userId }) => userId !== viewerId))) {
    return null;
  }

  const members = new Map<string, boolean>();
  let earliest = Infinity;
  let latest = -Infinity;
  let sends = 0;
  let flashes = 0;
  const gradedSends = [];
  for (const group of groups) {
    members.set(group.userId, group.hasPublicTick || !!members.get(group.userId));
    if (group.earliest) {
      earliest = Math.min(earliest, tickTimeMs(group.earliest));
    }
    if (group.latest) {
      latest = Math.max(latest, tickTimeMs(group.latest));
    }
    if (group.status !== 'send' && group.status !== 'flash') {
      continue;
    }
    sends += group.tickCount;
    if (group.status === 'flash') {
      flashes += group.tickCount;
    }
    if (group.difficulty != null) {
      gradedSends.push({ boardType: group.boardType, difficulty: Number(group.difficulty), sends: group.tickCount });
    }
  }
  const bars = gradeBars(gradedSends, input.gradeFormat);
  return {
    kind: 'session',
    sends,
    flashes,
    bars,
    hardest: bars.at(-1)?.grade ?? null,
    durationMinutes: latest > earliest ? Math.round((latest - earliest) / 60_000) || null : null,
    crew: input.crew ? await crewPhotos(input.id, members) : null,
  };
}
