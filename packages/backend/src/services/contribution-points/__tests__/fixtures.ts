/**
 * Fixtures for the contribution points worker tests: three setters with one
 * Boardsesh climb each, a sender, and readers for the ledger and totals.
 * Server times are relative to now, so a test that needs a week reads it from
 * the facts (`senderWeeks`) instead of assuming one.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { isoWeek } from '@boardsesh/contribution-points';
import {
  boardBetaLinks,
  boardClimbAliases,
  boardClimbGrades,
  boardClimbs,
  boardDifficultyGrades,
  boardseshTicks,
  betaLinkRemovals,
  contributionDirty,
  contributionOverrideEvents,
  contributionOverrides,
  contributionPoints,
  contributionSendBlockers,
  contributionState,
  contributionTickFacts,
  contributionTotals,
  users,
} from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { describeNewBetaLink } from '../../../graphql/resolvers/ticks/beta-link-insert';
import { insertUserBetaLink, type UserBetaLink } from '../../../graphql/resolvers/ticks/insert-beta-link';
import { tickMutations } from '../../../graphql/resolvers/ticks/mutations';
import { userMutations } from '../../../graphql/resolvers/users/mutations';
import { waitForLogbookFeedHorizon } from '../../../__tests__/logbook-feed-horizon';
import type { ContributionEnvironment } from '../flag';
import type { ContributionPageSizes } from '../outbox-pages';
import { runContributionPoints } from '../worker';

export const BOARD = 'kilter';
/** The one board whose catalogue benchmark is a strength grade. */
export const MOONBOARD = 'moonboard';
export const ANGLE = 40;
export const LAYOUT = 1;
export const SENDER = 'cp-sender';
export const SETTERS = ['cp-setter-a', 'cp-setter-b', 'cp-setter-c'] as const;
export const CLIMBS = ['cp-climb-a', 'cp-climb-b', 'cp-climb-c'] as const;
export const ALL_USERS = [SENDER, ...SETTERS];
/** A climb uuid the alias tests point at a test climb. */
export const ALIAS_CLIMB = 'cp-climb-alias';
/**
 * Difficulties far above any real board grade, so the strength tests own their
 * `board_difficulty_grades` names outright on both boards and `resetLedger`
 * removes exactly those rows again.
 */
export const STRENGTH_TEST_GRADES = new Map([
  [90, 'test/V6'],
  // V7 is skipped, so a tie at 90.5 moves the bonus (3 or 4) with the rounding rule.
  [91, 'test/V8'],
  [96, 'test/V10'],
]);
const STRENGTH_TEST_BOARDS = [BOARD, MOONBOARD];

/** Name the strength test difficulties on a board. */
export async function nameTestGrades(boardType: string): Promise<void> {
  await db
    .insert(boardDifficultyGrades)
    .values([...STRENGTH_TEST_GRADES].map(([difficulty, boulderName]) => ({ boardType, difficulty, boulderName })))
    .onConflictDoUpdate({
      target: [boardDifficultyGrades.boardType, boardDifficultyGrades.difficulty],
      set: { boulderName: sql`excluded.boulder_name` },
    });
}

let nextTick = 0;

/** The parts of a climber's beta row a test picks; `describeNewBetaLink` adds the video's columns. */
export type TestBetaLink = Omit<UserBetaLink, 'shortcode' | 'videoIdentity' | 'isListed'>;

/**
 * A climber's beta insert as `attachBetaLink` makes it, in its own transaction:
 * the video's columns from `describeNewBetaLink`, then `insertUserBetaLink`.
 * False when the row was already there.
 */
export async function postUserBeta({ link, thumbnail, foreignUsername, ...row }: TestBetaLink): Promise<boolean> {
  return db.transaction(async (tx) => {
    const video = await describeNewBetaLink(tx, { ...row, link }, { thumbnail, foreignUsername }, 'throw');
    return insertUserBetaLink(tx, { ...row, ...video });
  });
}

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
    .onConflictDoUpdate({ target: [boardClimbs.uuid], set: { isHidden: false, isListed: true, isDraft: false } });
}

/** Clear the rebuild the worker's first run asks for, as if it had run over an empty history. */
export async function finishRebuild(): Promise<void> {
  await db.update(contributionState).set({ rebuildCursor: null });
}

/**
 * Empty every contribution table and this file's ticks and beta, then let the worker
 * start its cursor afresh, with the rebuild that asks for already done.
 */
export async function resetLedger(): Promise<void> {
  await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, ALL_USERS));
  await db.delete(boardBetaLinks).where(inArray(boardBetaLinks.climbUuid, [...CLIMBS, ALIAS_CLIMB]));
  await db.delete(betaLinkRemovals).where(inArray(betaLinkRemovals.climbUuid, [...CLIMBS, ALIAS_CLIMB]));
  await db.delete(boardClimbAliases).where(eq(boardClimbAliases.aliasUuid, ALIAS_CLIMB));
  await db.delete(boardClimbGrades).where(inArray(boardClimbGrades.climbUuid, [...CLIMBS]));
  await db
    .delete(boardDifficultyGrades)
    .where(
      and(
        inArray(boardDifficultyGrades.boardType, STRENGTH_TEST_BOARDS),
        inArray(boardDifficultyGrades.difficulty, [...STRENGTH_TEST_GRADES.keys()]),
      ),
    );
  for (const table of [
    contributionPoints,
    contributionTotals,
    contributionTickFacts,
    contributionSendBlockers,
    contributionDirty,
    contributionState,
    contributionOverrides,
    contributionOverrideEvents,
  ]) {
    await db.delete(table);
  }
  await settleAndRun();
  await finishRebuild();
}

/** A tick written straight to the table, at a server time in the past. Native send by default. */
export async function insertPastSend(options: {
  climbUuid: string;
  daysAgo: number;
  /** The climbed-at time, when it differs from the server time (a backdated log). */
  climbedDaysAgo?: number;
  origin?: 'native' | 'aurora_pull' | 'kilter_pull';
  status?: 'send' | 'flash' | 'attempt';
  kilterDetached?: boolean;
  reportingBoardId?: number;
  reportingGymId?: number;
  userId?: string;
}): Promise<string> {
  nextTick += 1;
  const uuid = `cp-tick-${process.pid}-${nextTick}`;
  const createdAt = sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${options.daysAgo})`;
  const climbedAt = sql`(now() AT TIME ZONE 'UTC') - make_interval(days => ${options.climbedDaysAgo ?? options.daysAgo})`;
  await db.insert(boardseshTicks).values({
    uuid,
    userId: options.userId ?? SENDER,
    boardType: BOARD,
    climbUuid: options.climbUuid,
    angle: ANGLE,
    status: options.status ?? 'send',
    origin: options.origin ?? 'native',
    attemptCount: 1,
    climbedAt: sql`${climbedAt}`,
    createdAt: sql`${createdAt}`,
    kilterDetachedAt: options.kilterDetached ? sql`now() AT TIME ZONE 'UTC'` : undefined,
    reportingBoardId: options.reportingBoardId,
    reportingGymId: options.reportingGymId,
  });
  return uuid;
}

export const senderContext = (): ConnectionContext =>
  ({
    connectionId: `conn-${Math.random().toString(36).slice(2)}`,
    isAuthenticated: true,
    userId: SENDER,
  }) as ConnectionContext;

/** Sends on the first two setters' climbs, two days ago; the first carries a board and a gym. */
export async function sendFirstTwoSetters(): Promise<void> {
  await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 2, reportingBoardId: 501, reportingGymId: 77 });
  await insertPastSend({ climbUuid: CLIMBS[1], daysAgo: 1 });
}

/** The send that reaches a third setter, through the real resolver. */
export async function saveThirdSetterSend(quality: number | null): Promise<string> {
  await tickMutations.saveTick(
    undefined,
    {
      input: {
        boardType: BOARD,
        climbUuid: CLIMBS[2],
        angle: ANGLE,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        quality,
        difficulty: 17,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date().toISOString(),
      },
    },
    senderContext(),
  );
  const [tick] = await db
    .select({ uuid: boardseshTicks.uuid })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.climbUuid, CLIMBS[2]));
  return tick.uuid;
}

/**
 * Delete an account through the real mutation. Production cascades the ticks
 * with the account, and that cascade is what deletion purges from the change
 * feed; it also clears the account from the beta rows it posted (0093). The
 * shared test schema leaves both foreign keys out, so add them for the call
 * and always drop both, each on its own, so a failure can't strand one in the
 * per-worker database.
 */
export async function deleteAccountOf(userId: string): Promise<void> {
  try {
    await db.execute(sql`
      ALTER TABLE boardsesh_ticks ADD CONSTRAINT contribution_test_tick_user_fk
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    `);
    await db.execute(sql`
      ALTER TABLE board_beta_links ADD CONSTRAINT contribution_test_beta_user_fk
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    `);
    const context: ConnectionContext = {
      connectionId: 'contribution-account-deletion',
      transport: 'http',
      isAuthenticated: true,
      userId,
    };
    await userMutations.deleteAccount(undefined, { input: { removeSetterName: false } }, context);
  } finally {
    try {
      await db.execute(sql`ALTER TABLE boardsesh_ticks DROP CONSTRAINT IF EXISTS contribution_test_tick_user_fk`);
    } finally {
      await db.execute(sql`ALTER TABLE board_beta_links DROP CONSTRAINT IF EXISTS contribution_test_beta_user_fk`);
    }
  }
}

export async function deleteSenderAccount(): Promise<void> {
  await deleteAccountOf(SENDER);
}

/** Wait until every committed write is below the feed horizon, then run the worker to the end. */
export async function settleAndRun(environment: ContributionEnvironment = {}, pageSizes?: ContributionPageSizes) {
  await waitForLogbookFeedHorizon();
  return runContributionPoints({ environment, pageSizes });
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
      climbUuid: contributionPoints.climbUuid,
      bucket: contributionPoints.bucket,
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
        climbing: row.climbingPoints,
        setting: row.settingPoints,
        help: row.helpPoints,
        community: row.communityPoints,
      },
    ]),
  );
}

/** The ISO weeks (server time) the sender has facts in: one participation row each. */
export async function senderWeeks(): Promise<string[]> {
  const facts = await db
    .select({ createdAt: contributionTickFacts.createdAt })
    .from(contributionTickFacts)
    .where(eq(contributionTickFacts.userId, SENDER));
  return [...new Set(facts.map((fact) => isoWeek(fact.createdAt)))].sort();
}

/** What a live row is worth, by earner and kind. */
export async function livePoints(): Promise<Map<string, number>> {
  const points = new Map<string, number>();
  for (const row of await ledgerRows()) {
    if (!row.revoked) {
      const key = `${row.userId}:${row.kind}`;
      points.set(key, (points.get(key) ?? 0) + row.points);
    }
  }
  return points;
}

/** The outbox keys waiting for the worker, sorted. */
export async function dirtyKeys(): Promise<string[]> {
  const entries = await db.select({ groupKey: contributionDirty.groupKey }).from(contributionDirty);
  return entries.map((entry) => entry.groupKey).sort();
}

/** `[earner, kind, revoked, reason]` per ledger row, for a compact comparison. */
export async function rowStates() {
  return (await ledgerRows()).map((row) => [row.userId, row.kind, row.revoked, row.revokeReason]);
}
