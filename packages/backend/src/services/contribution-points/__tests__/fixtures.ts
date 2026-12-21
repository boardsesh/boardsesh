/**
 * Fixtures for the contribution points worker tests: three setters with one
 * Boardsesh climb each, a sender old enough to earn, and readers for the
 * ledger and totals. Accounts are 30 days old so every send passes the 14-day
 * age gate.
 */
import { asc, inArray, sql } from 'drizzle-orm';
import {
  boardClimbs,
  boardseshTicks,
  contributionDirty,
  contributionOverrides,
  contributionPoints,
  contributionState,
  contributionTickFacts,
  contributionTotals,
  users,
} from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { waitForLogbookFeedHorizon } from '../../../__tests__/logbook-feed-horizon';
import type { ContributionEnvironment } from '../flag';
import { runContributionPoints } from '../worker';

export const BOARD = 'kilter';
export const ANGLE = 40;
export const LAYOUT = 1;
export const SENDER = 'cp-sender';
export const SETTERS = ['cp-setter-a', 'cp-setter-b', 'cp-setter-c'] as const;
export const CLIMBS = ['cp-climb-a', 'cp-climb-b', 'cp-climb-c'] as const;
export const ALL_USERS = [SENDER, ...SETTERS];

let nextTick = 0;

export async function seedAccountsAndClimbs(): Promise<void> {
  await db
    .insert(users)
    .values(
      ALL_USERS.map((userId) => ({
        id: userId,
        email: `${userId}@test.com`,
        name: userId,
        createdAt: sql`now() - interval '30 days'`,
        updatedAt: sql`now()`,
      })),
    )
    .onConflictDoNothing();
  await db
    .insert(boardClimbs)
    .values(
      CLIMBS.map((climbUuid, index) => ({
        uuid: climbUuid,
        boardType: BOARD,
        layoutId: LAYOUT,
        userId: SETTERS[index],
        setterUsername: SETTERS[index],
        name: climbUuid,
        frames: 'p1r12',
        isDraft: false,
        isListed: true,
      })),
    )
    .onConflictDoNothing();
}

/** Empty every contribution table and this file's ticks, then let the worker start its cursor afresh. */
export async function resetLedger(): Promise<void> {
  await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, ALL_USERS));
  for (const table of [
    contributionPoints,
    contributionTotals,
    contributionTickFacts,
    contributionDirty,
    contributionState,
    contributionOverrides,
  ]) {
    await db.delete(table);
  }
  await settleAndRun();
}

/** A native send written straight to the table, at a server time in the past. */
export async function insertPastSend(options: {
  climbUuid: string;
  daysAgo: number;
  reportingBoardId?: number;
  reportingGymId?: number;
}): Promise<string> {
  nextTick += 1;
  const uuid = `cp-tick-${process.pid}-${nextTick}`;
  const createdAt = sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${options.daysAgo})`;
  await db.insert(boardseshTicks).values({
    uuid,
    userId: SENDER,
    boardType: BOARD,
    climbUuid: options.climbUuid,
    angle: ANGLE,
    status: 'send',
    attemptCount: 1,
    climbedAt: sql`${createdAt}`,
    createdAt: sql`${createdAt}`,
    reportingBoardId: options.reportingBoardId,
    reportingGymId: options.reportingGymId,
  });
  return uuid;
}

/** Wait until every committed write is below the feed horizon, then run the worker to the end. */
export async function settleAndRun(environment: ContributionEnvironment = {}) {
  await waitForLogbookFeedHorizon();
  return runContributionPoints({ environment });
}

export async function ledgerRows() {
  return db
    .select({
      userId: contributionPoints.userId,
      actorId: contributionPoints.actorId,
      kind: contributionPoints.kind,
      sourceId: contributionPoints.sourceId,
      points: contributionPoints.points,
      earnedAt: contributionPoints.earnedAt,
      boardId: contributionPoints.boardId,
      gymId: contributionPoints.gymId,
      layoutId: contributionPoints.layoutId,
      tickUuid: contributionPoints.tickUuid,
      revoked: sql<boolean>`${contributionPoints.revokedAt} IS NOT NULL`,
      revokeReason: contributionPoints.revokeReason,
    })
    .from(contributionPoints)
    .orderBy(
      asc(contributionPoints.userId),
      asc(contributionPoints.kind),
      asc(contributionPoints.sourceId),
      asc(contributionPoints.id),
    );
}

export async function totalsByUser() {
  const rows = await db.select().from(contributionTotals).orderBy(asc(contributionTotals.userId));
  return new Map(
    rows.map((row) => [
      row.userId,
      {
        lifetime: row.lifetimePoints,
        setting: row.settingPoints,
        help: row.helpPoints,
        community: row.communityPoints,
      },
    ]),
  );
}
