/**
 * The equivalence harness (#8409, plan 7.1): run a script of real writes with
 * the worker after every step, then check that the ledger the incremental path
 * built is the one a rebuild from source data builds.
 *
 * The world: six climbers, the first four each the setter of one Boardsesh
 * climb, ten more climbers (the crowd) for the rank-10 boundaries, 31 more
 * climbs by the fourth setter for the weekly caps, a catalogue climb with no
 * Boardsesh author, and two more catalogue climbs a script can chain as
 * aliases (`eq-alias-a` → `eq-alias-x` → a canonical climb). Every account opens
 * on 1 January 2026. Server time is the test clock (`saveTick` stamps
 * `created_at` from `Date`), so a script can cross days and weeks without
 * waiting.
 *
 * `assertRebuildEquivalence` checks, in order:
 * 1. the unscoped planners over every fact want exactly the live rows;
 * 2. a rebuild over the incremental ledger writes nothing;
 * 3. a rebuild into emptied facts, ledger and totals gives the same live rows
 *    and the same totals;
 * 4. no row names a deleted account or a deleted tick.
 *
 * Invites (`referral-integration.md` 11.2) are planned in the same checks:
 * the oracle adds `planReferralRows` over every `referrals` row against the
 * stored cutoff, and the reset clears Codex's referral tables (test database
 * only). Their actions live in scripted/referral-actions.ts.
 */
import { expect, vi } from 'vite-plus/test';
import { asc, inArray, isNull, sql } from 'drizzle-orm';
import {
  boardBetaLinks,
  boardClimbAliases,
  boardClimbGrades,
  boardClimbs,
  boardseshTicks,
  contentPrivacy,
  contributionDirty,
  contributionOverrideEvents,
  contributionOverrides,
  contributionPoints,
  contributionSendBlockers,
  contributionState,
  contributionTickFacts,
  contributionTotals,
  referralAccounts,
  referralAlerts,
  referralBonuses,
  referralDeals,
  referralNames,
  referralProgress,
  referralReviews,
  referrals,
  users,
} from '@boardsesh/db/schema';
import {
  isSend,
  planBetaRows,
  planClimbingRows,
  planRatingRows,
  planReferralRows,
  planSettingRows,
  type DesiredRow,
} from '@boardsesh/contribution-points';
import { db, type Database } from '../../../db/client';
import { waitForLogbookFeedHorizon } from '../../../__tests__/logbook-feed-horizon';
import { createBetaReader } from '../beta-reader';
import { uniqueRefs, uniqueTicks } from '../closures';
import { createFactReader } from '../fact-reader';
import { createGradeReader } from '../grade-reader';
import { readContributionRebuild, startContributionRebuild } from '../rebuild';
import { readReferralCutoff } from '../referral-cutoff';
import { readReferralFacts } from '../referral-facts';
import { runContributionPoints, type ContributionRunSummary } from '../worker';
import { INJECTED_FAILURE } from './failure-injection';
import { nameTestGrades } from './fixtures';

export const EQ_BOARD = 'kilter';
export const EQ_USERS = ['eq-u1', 'eq-u2', 'eq-u3', 'eq-u4', 'eq-u5', 'eq-u6'] as const;
export const EQ_CLIMBS = ['eq-climb-1', 'eq-climb-2', 'eq-climb-3', 'eq-climb-4'] as const;
export const EQ_SETTER_OF: Readonly<Record<string, string>> = Object.fromEntries(
  EQ_CLIMBS.map((climbUuid, index) => [climbUuid, EQ_USERS[index]]),
);
/** Ten more climbers, so a script can reach the tenth rater or sender of a climb. */
export const EQ_CROWD = Array.from({ length: 10 }, (_, index) => `eq-crowd-${index + 1}`);
/** 31 more climbs, all the fourth setter's, so one climber can pass the 30-a-week caps. */
export const EQ_CAP_CLIMBS = Array.from({ length: 31 }, (_, index) => `eq-cap-${String(index + 1).padStart(2, '0')}`);
/** A climb the Aurora catalogue set: no Boardsesh author, so it pays no setter. */
export const EQ_CATALOG_CLIMB = 'eq-catalog-1';
/** Catalogue climbs a script points at each other: `a` at `x`, and `x` at a canonical climb. */
export const EQ_ALIAS_CLIMBS = ['eq-alias-a', 'eq-alias-x'] as const;
const CATALOG_CLIMBS: readonly string[] = [EQ_CATALOG_CLIMB, ...EQ_ALIAS_CLIMBS];
/** The admin a script's vetoes and deal exclusions name; it earns nothing. */
export const EQ_ADMIN = 'eq-admin';
const ALL_USERS = [...EQ_USERS, ...EQ_CROWD, EQ_ADMIN];
const ALL_CLIMBS = [...EQ_CLIMBS, ...EQ_CAP_CLIMBS, ...CATALOG_CLIMBS];
/** A Monday, so a script's first week starts with it. */
export const SCRIPT_START = new Date('2026-03-02T09:00:00Z');

const COMPARED_COLUMNS = [
  'userId',
  'kind',
  'sourceId',
  'points',
  'boardType',
  'layoutId',
  'boardId',
  'gymId',
  'climbUuid',
  'tickUuid',
  'bucket',
  'configVersion',
] as const;

/** The columns plan 7.1 compares, with `earned_at` as an ISO instant. */
export type ComparedRow = { [Column in (typeof COMPARED_COLUMNS)[number]]: string | number | null } & {
  earnedAt: string;
};

export type LedgerSnapshot = { live: ComparedRow[]; totals: Record<string, number[]> };

/** A planner row or a ledger row, reduced to the compared columns. */
function compared(row: Pick<DesiredRow, (typeof COMPARED_COLUMNS)[number] | 'earnedAt'> | ComparedSource): ComparedRow {
  const values = Object.fromEntries(COMPARED_COLUMNS.map((column) => [column, row[column]]));
  return { ...values, earnedAt: row.earnedAt.toISOString() } as ComparedRow;
}

type ComparedSource = typeof contributionPoints.$inferSelect;

function sortCompared(rows: ComparedRow[]): ComparedRow[] {
  const key = (row: ComparedRow) => `${row.userId}\u0000${row.kind}\u0000${row.sourceId}`;
  // Code-unit order, as the planners sort: a locale order would skip the separators.
  return rows.sort((left, right) => {
    if (key(left) === key(right)) {
      return 0;
    }
    return key(left) < key(right) ? -1 : 1;
  });
}

/** Freeze `Date` at the script's start. Only `Date` is faked: timers and the database run for real. */
export function useScriptClock(start: Date = SCRIPT_START): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
}

export function advanceClock(milliseconds: number): void {
  vi.setSystemTime(new Date(Date.now() + milliseconds));
}

/** Fresh accounts and climbs, nothing else of theirs, and a worker that replans from the first change. */
export async function resetEquivalenceWorld(): Promise<void> {
  await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, ALL_USERS));
  await db.delete(boardBetaLinks).where(inArray(boardBetaLinks.climbUuid, ALL_CLIMBS));
  await db.delete(boardClimbGrades).where(inArray(boardClimbGrades.climbUuid, ALL_CLIMBS));
  await db.delete(boardClimbAliases).where(inArray(boardClimbAliases.aliasUuid, ALL_CLIMBS));
  await db.delete(contentPrivacy).where(inArray(contentPrivacy.ownerId, ALL_USERS));
  for (const table of [
    contributionPoints,
    contributionTotals,
    contributionTickFacts,
    contributionSendBlockers,
    contributionDirty,
    contributionState,
    contributionOverrides,
    contributionOverrideEvents,
    // Codex's referral tables, in foreign-key order (test database only).
    referralReviews,
    referralBonuses,
    referrals,
    referralDeals,
    referralAlerts,
    referralProgress,
    referralNames,
    referralAccounts,
  ]) {
    await db.delete(table);
  }
  await db.delete(users).where(inArray(users.id, ALL_USERS));
  await db.insert(users).values(
    ALL_USERS.map((userId) => ({
      id: userId,
      email: `${userId}@test.com`,
      name: userId,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    })),
  );
  await db.delete(boardClimbs).where(inArray(boardClimbs.uuid, ALL_CLIMBS));
  await db.insert(boardClimbs).values(
    ALL_CLIMBS.map((climbUuid) => ({
      uuid: climbUuid,
      boardType: EQ_BOARD,
      layoutId: 1,
      userId: CATALOG_CLIMBS.includes(climbUuid) ? null : (EQ_SETTER_OF[climbUuid] ?? EQ_USERS[3]),
      setterUsername: CATALOG_CLIMBS.includes(climbUuid) ? 'upstream' : (EQ_SETTER_OF[climbUuid] ?? EQ_USERS[3]),
      name: climbUuid,
      frames: 'p1r12',
      angle: 40,
      isDraft: false,
      isListed: true,
      publishedAt: '2026-01-02T00:00:00.000Z',
    })),
  );
  // The strength grades a script sets (90 is V6, 96 is V10) need their names on the board.
  await nameTestGrades(EQ_BOARD);
  await runWorker();
  await db.update(contributionState).set({ rebuildCursor: null });
}

/** A database whose worker transactions read in another session TimeZone. */
export function withSessionTimeZone(timeZone: string): Database {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property !== 'transaction') {
        return Reflect.get(target, property, receiver);
      }
      const transaction: Database['transaction'] = (callback, config) =>
        target.transaction(async (tx) => {
          await tx.execute(sql`select set_config('TimeZone', ${timeZone}, true)`);
          return callback(tx);
        }, config);
      return transaction;
    },
  });
}

/** Run the worker to the end, rerunning after an injected failure as the job queue's retry would. */
export async function runWorker(
  database: Database = db,
  options: { contributorsEnabled?: boolean } = {},
): Promise<ContributionRunSummary> {
  await waitForLogbookFeedHorizon();
  for (let attempt = 0; ; attempt++) {
    try {
      return await runContributionPoints({ environment: {}, database, ...options });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== INJECTED_FAILURE || attempt >= 20) {
        throw error;
      }
    }
  }
}

export async function snapshotLedger(): Promise<LedgerSnapshot> {
  const live = await db
    .select()
    .from(contributionPoints)
    .where(isNull(contributionPoints.revokedAt))
    .orderBy(asc(contributionPoints.id));
  const totals = await db.select().from(contributionTotals).orderBy(asc(contributionTotals.userId));
  return {
    live: sortCompared(live.map(compared)),
    totals: Object.fromEntries(
      totals
        // A totals row the worker zeroed and a missing one say the same thing.
        .filter((row) => row.lifetimePoints !== 0)
        .map((row) => [
          row.userId,
          [row.lifetimePoints, row.climbingPoints, row.settingPoints, row.helpPoints, row.communityPoints],
        ]),
    ),
  };
}

/** What the planners want over every fact, unscoped: the oracle both paths must match. */
async function plannedOverAllFacts(): Promise<ComparedRow[]> {
  return db.transaction(async (transaction) => {
    const reader = createFactReader(transaction);
    const factUsers = await transaction
      .selectDistinct({ userId: contributionTickFacts.userId })
      .from(contributionTickFacts);
    const climbRefs = ALL_CLIMBS.map((climbUuid) => ({ boardType: EQ_BOARD, climbUuid }));
    const ticks = uniqueTicks(
      await reader.ticksOfUsers(factUsers.map((row) => row.userId)),
      await reader.blockersOnClimbs(climbRefs),
    );
    const sendAngles = uniqueRefs(
      ticks
        .filter(isSend)
        .map((tick) => ({ boardType: tick.boardType, climbUuid: tick.canonicalClimbUuid, angle: tick.angle })),
      (ref) => `${ref.boardType}:${ref.climbUuid}:${ref.angle}`,
    );
    const facts = {
      climbs: [...(await reader.climbs(climbRefs)).values()],
      ticks,
      grades: await createGradeReader(transaction).gradesAt(sendAngles),
      overrides: await reader.overrides(),
    };
    const betas = await createBetaReader(transaction).betasOnClimbs(climbRefs);
    const inviters = await transaction.selectDistinct({ userId: referrals.referrerId }).from(referrals);
    const rows = [
      ...planClimbingRows(facts),
      ...planRatingRows(facts),
      ...planSettingRows(facts),
      ...planBetaRows({ ...facts, betas }),
      ...planReferralRows({
        referrals: await readReferralFacts(
          transaction,
          inviters.map((row) => row.userId),
        ),
        referralCutoff: await readReferralCutoff(transaction),
        overrides: facts.overrides,
      }),
    ];
    return sortCompared(rows.map(compared));
  });
}

/** The incremental ledger's live rows are what the unscoped planners want right now. */
export async function expectLedgerMatchesPlanners(): Promise<void> {
  expect((await snapshotLedger()).live).toEqual(await plannedOverAllFacts());
}

/** Start a rebuild and run the worker until it is done. */
export async function rebuild(database: Database = db): Promise<ContributionRunSummary[]> {
  await startContributionRebuild(db);
  const runs: ContributionRunSummary[] = [];
  while ((await readContributionRebuild(db))?.state !== 'idle') {
    runs.push(await runWorker(database));
    expect(runs.length).toBeLessThan(20);
  }
  return runs;
}

/**
 * What a script deleted. A deleted account's ticks go with it, and its rows are
 * anonymised, so no row may name them at all. A tick deleted on its own leaves
 * the rows it caused revoked as history, so only live rows must not name it.
 */
export type DeletedSources = {
  userIds: readonly string[];
  accountTickUuids: readonly string[];
  tickUuids: readonly string[];
};

export const NOTHING_DELETED: DeletedSources = { userIds: [], accountTickUuids: [], tickUuids: [] };

/** Plan 7.1: no row's `actor_id`, `tick_uuid` or `source_id` points at a deleted account or tick. */
export async function expectNoDeletedReferences(deleted: DeletedSources): Promise<void> {
  const rows = await db.select().from(contributionPoints);
  const userIds = new Set(deleted.userIds);
  const accountTickUuids = new Set(deleted.accountTickUuids);
  const tickUuids = new Set(deleted.tickUuids);
  const namesDeletedAccount = (row: (typeof rows)[number]) =>
    userIds.has(row.userId) ||
    (row.actorId !== null && userIds.has(row.actorId)) ||
    (row.tickUuid !== null && accountTickUuids.has(row.tickUuid)) ||
    deleted.userIds.some((userId) => row.sourceId.split(':').includes(userId));
  const liveOnDeletedTick = (row: (typeof rows)[number]) =>
    row.revokedAt === null && row.tickUuid !== null && tickUuids.has(row.tickUuid);
  expect(rows.filter((row) => namesDeletedAccount(row) || liveOnDeletedTick(row))).toEqual([]);
}

/**
 * The equivalence check of plan 7.1, run once a script has finished (the
 * worker has already run after every step). `database` is what the rebuild's
 * worker runs read through, so a script can build the ledger in one session
 * TimeZone and rebuild it in another.
 */
export async function assertRebuildEquivalence(
  deleted: DeletedSources,
  database: Database = db,
): Promise<LedgerSnapshot> {
  const incremental = await snapshotLedger();
  await expectLedgerMatchesPlanners();
  await expectNoDeletedReferences(deleted);

  const inPlace = await rebuild(database);
  const writes = inPlace.map((run) => [run.inserted, run.revoked, run.superseded, run.restored, run.totalsCorrected]);
  // A failed page is rolled back and rerun, so even with injection the net writes are none.
  expect(writes.flat().every((count) => count === 0)).toBe(true);
  expect(await snapshotLedger()).toEqual(incremental);

  for (const table of [contributionPoints, contributionTotals, contributionTickFacts, contributionSendBlockers]) {
    await db.delete(table);
  }
  await rebuild(database);
  const rebuilt = await snapshotLedger();
  expect(rebuilt.live).toEqual(incremental.live);
  expect(rebuilt.totals).toEqual(incremental.totals);
  await expectNoDeletedReferences(deleted);
  return incremental;
}
