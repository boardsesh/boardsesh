/**
 * Direct ledger rows for the contribution read tests: the history reader only
 * reads `contribution_points`, so these tests write rows in any shape the
 * worker can leave behind (taken back for each reason, superseded, anonymised,
 * on a draft or spray climb) without driving the worker there.
 */
import { inArray, sql } from 'drizzle-orm';
import {
  climbAngleSourceId,
  climbSourceId,
  isoWeek,
  kindConfig,
  utcMonth,
  weekSourceId,
  type ContributionRevokeReason,
  type HistoryLedgerRow,
  type LiveContributionKind,
} from '@boardsesh/contribution-points';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ContributionHistoryGroup } from '@boardsesh/shared-schema/generated';
import { boardClimbs, contributionPoints, contributionTickFacts, users } from '@boardsesh/db/schema';
import { db } from '../../../../db/client';

export const BOARD = 'kilter';
export const EARNER = 'cp-read-earner';
export const OTHER_SETTER = 'cp-read-setter';
export const NEW_CLIMBER = 'cp-read-new';
export const READ_USERS = [EARNER, OTHER_SETTER, NEW_CLIMBER];
export const READABLE_CLIMBS = ['cp-read-climb-a', 'cp-read-climb-b'] as const;
export const DRAFT_CLIMB = 'cp-read-climb-draft';
export const SPRAY_CLIMB = 'cp-read-climb-spray';
const ALL_CLIMBS = [...READABLE_CLIMBS, DRAFT_CLIMB, SPRAY_CLIMB];

export function contextFor(userId: string | null): ConnectionContext {
  return {
    connectionId: `contribution-read-${Math.random().toString(36).slice(2)}`,
    isAuthenticated: userId !== null,
    userId: userId ?? undefined,
  } as ConnectionContext;
}

export async function seedReadAccountsAndClimbs(): Promise<void> {
  await db
    .insert(users)
    .values(
      READ_USERS.map((userId) => ({
        id: userId,
        email: `${userId}@test.com`,
        name: `Name of ${userId}`,
        createdAt: sql`now() - interval '30 days'`,
        updatedAt: sql`now()`,
      })),
    )
    .onConflictDoNothing();
  await db
    .insert(boardClimbs)
    .values(
      ALL_CLIMBS.map((climbUuid) => ({
        uuid: climbUuid,
        boardType: climbUuid === SPRAY_CLIMB ? 'spray' : BOARD,
        layoutId: 1,
        userId: OTHER_SETTER,
        setterUsername: OTHER_SETTER,
        name: `Climb ${climbUuid}`,
        frames: 'p1r12',
        isDraft: climbUuid === DRAFT_CLIMB,
        isListed: true,
      })),
    )
    .onConflictDoNothing();
}

export async function clearReadFixtures(): Promise<void> {
  await db.delete(contributionPoints).where(inArray(contributionPoints.userId, READ_USERS));
  await db.delete(contributionTickFacts).where(inArray(contributionTickFacts.climbUuid, ALL_CLIMBS));
}

export async function removeReadFixtures(): Promise<void> {
  await clearReadFixtures();
  await db.delete(boardClimbs).where(inArray(boardClimbs.uuid, ALL_CLIMBS));
  await db.delete(users).where(inArray(users.id, READ_USERS));
}

export type SeedRow = {
  kind: LiveContributionKind;
  climbUuid: string | null;
  earnedAt: Date;
  points?: number;
  /**
   * Defaults to the kind's natural source: the week, the climb, the climb at
   * 40 degrees, or a fresh sender, video or invitee. Give one to share it.
   */
  sourceId?: string;
  revokeReason?: ContributionRevokeReason;
  /** A live send's fact angle, written to `contribution_tick_facts`. */
  factAngle?: number;
  userId?: string;
};

const RATING_ANGLE = 40;
let nextSeed = 0;

function defaultSourceId(seed: SeedRow, boardType: string | null): string {
  const sourceType = kindConfig(seed.kind).sourceType;
  if (sourceType === 'week') {
    return weekSourceId(isoWeek(seed.earnedAt));
  }
  if (boardType && seed.climbUuid && sourceType === 'climb') {
    return climbSourceId(boardType, seed.climbUuid);
  }
  if (boardType && seed.climbUuid && sourceType === 'climb_angle') {
    return climbAngleSourceId(boardType, seed.climbUuid, RATING_ANGLE);
  }
  return `${boardType}:${seed.climbUuid}:seed-${nextSeed}`;
}

/** The cap bucket the worker would store: the signup month for invites, else the ISO week. */
function bucketOf(seed: SeedRow): string {
  return kindConfig(seed.kind).category === 'community' ? utcMonth(seed.earnedAt) : isoWeek(seed.earnedAt);
}

function boardTypeOf(climbUuid: string | null): string | null {
  if (climbUuid === null) {
    return null;
  }
  return climbUuid === SPRAY_CLIMB ? 'spray' : BOARD;
}

/** Insert ledger rows and return them as the history model's input would read them. */
export async function insertLedgerRows(seeds: readonly SeedRow[]): Promise<HistoryLedgerRow[]> {
  const modelRows: HistoryLedgerRow[] = [];
  for (const seed of seeds) {
    nextSeed += 1;
    const config = kindConfig(seed.kind);
    const boardType = boardTypeOf(seed.climbUuid);
    const sourceId = seed.sourceId ?? defaultSourceId(seed, boardType);
    const tickUuid = seed.factAngle === undefined ? null : `cp-read-tick-${process.pid}-${nextSeed}`;
    if (tickUuid && seed.climbUuid && boardType && seed.factAngle !== undefined) {
      await db.insert(contributionTickFacts).values({
        tickUuid,
        tickId: 9_000_000 + nextSeed,
        userId: OTHER_SETTER,
        boardType,
        climbUuid: seed.climbUuid,
        canonicalClimbUuid: seed.climbUuid,
        angle: seed.factAngle,
        status: 'send',
        createdAt: seed.earnedAt,
        climbedAt: seed.earnedAt,
      });
    }
    const points = seed.points ?? 2;
    const revokedAt = seed.revokeReason ? new Date(seed.earnedAt.getTime() + 60_000) : null;
    await db.insert(contributionPoints).values({
      userId: seed.userId ?? EARNER,
      actorId: OTHER_SETTER,
      boardType,
      layoutId: boardType ? 1 : null,
      climbUuid: seed.climbUuid,
      tickUuid,
      kind: seed.kind,
      category: config.category,
      sourceType: config.sourceType,
      sourceId,
      bucket: bucketOf(seed),
      points,
      configVersion: 1,
      earnedAt: seed.earnedAt,
      revokedAt,
      revokeReason: seed.revokeReason ?? null,
    });
    const readable = seed.climbUuid !== null && READABLE_CLIMBS.some((climbUuid) => climbUuid === seed.climbUuid);
    const ratingAngle = config.sourceType === 'climb_angle' ? Number(sourceId.split(':').pop()) : null;
    modelRows.push({
      kind: seed.kind,
      sourceId,
      points,
      earnedAt: seed.earnedAt,
      revokedAt,
      revokeReason: seed.revokeReason ?? null,
      boardType,
      climbUuid: seed.climbUuid,
      angle: ratingAngle ?? (revokedAt === null ? (seed.factAngle ?? null) : null),
      climbReadable: readable,
    });
  }
  return modelRows;
}

/** An API group in the history model's shape, for a direct comparison. */
export function asModelGroup(group: ContributionHistoryGroup) {
  return {
    period: group.period,
    periodKind: group.periodKind,
    kindGroup: group.kind,
    climb: group.climb ? { boardType: group.climb.boardType, climbUuid: group.climb.uuid } : null,
    unreadableClimb: group.unreadableClimb,
    angle: group.angle ?? null,
    count: group.count,
    points: group.points,
    revoked: group.revoked,
    reason: group.revokeReason ?? null,
  };
}
