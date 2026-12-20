import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { userLogbookImports } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { runLogbookArrivalSweep } from '../services/logbook-import/arrival-sweep';
import { logbookImportOnboardingFlag } from '../services/logbook-import/brands';
import {
  DAY_MS,
  ensureLogbookImportTables,
  insertClimb,
  insertClimber,
  insertCredential,
  insertDevice,
  insertTicks,
  removeLogbookFixtures,
} from './logbook-import-fixtures';

/**
 * The sweep walks the whole window, so links it skips for now (no sends yet,
 * flag off) cannot hide an older arrival until that one ages out unpushed.
 * The instant is years after every other suite's rows.
 */

const PREFIX = 'lbi-page-';
const SWEEP_NOW = new Date('2032-03-01T12:00:00.000Z');
const before = (days: number) => new Date(SWEEP_NOW.getTime() - days * DAY_MS);
const CLIMB = `${PREFIX}kilter-climb`;
const ELIGIBLE = `${PREFIX}older-eligible`;
const NEWER_LINKS = 150;

function fakeBoss() {
  return { send: vi.fn(async () => 'job-1') } as unknown as PgBoss;
}

/** A Kilter link made `linkedDaysAgo` whose copy finished, holding `sends` sends and one attempt. */
async function linkedKilterClimber(userId: string, linkedDaysAgo: number, sends: number): Promise<void> {
  await insertClimber(userId, before(400));
  await insertCredential(userId, 'kilter', { createdAt: before(linkedDaysAgo), lastSyncAt: before(0.5) });
  const statuses = [...Array.from({ length: sends }, () => 'send' as const), 'attempt' as const];
  await insertTicks(
    userId,
    statuses.map((status, index) => ({
      climbUuid: CLIMB,
      origin: 'kilter_pull' as const,
      status,
      climbedAt: before(200 + index),
      createdAt: before(linkedDaysAgo - 0.1),
    })),
  );
}

/**
 * One eligible link three days old, behind NEWER_LINKS newer links that each
 * stay ineligible: the first `withoutSends` have attempts only, the rest have
 * sends but the flag is off for them.
 */
async function seedCrowdedWindow(withoutSends: number): Promise<void> {
  await linkedKilterClimber(ELIGIBLE, 3, 2);
  await insertDevice(ELIGIBLE, before(-30));
  for (let index = 0; index < NEWER_LINKS; index += 1) {
    const linkedDaysAgo = 2.5 - (index * 1.5) / NEWER_LINKS;
    await linkedKilterClimber(`${PREFIX}newer-${index}`, linkedDaysAgo, index < withoutSends ? 0 : 1);
  }
  vi.spyOn(logbookImportOnboardingFlag, 'isEnabledFor').mockImplementation(async (userId) => userId === ELIGIBLE);
}

async function pushedMarks(): Promise<string[]> {
  const rows = await db
    .select({ userId: userLogbookImports.userId })
    .from(userLogbookImports)
    .where(and(eq(userLogbookImports.boardType, 'kilter'), isNotNull(userLogbookImports.arrivalNotifiedAt)));
  return rows.map(({ userId }) => userId).filter((userId) => userId.startsWith(PREFIX));
}

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(CLIMB, 'kilter');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(CLIMB, 'kilter');
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
});

describe('runLogbookArrivalSweep paging', () => {
  it('reaches an older arrival behind 150 newer links that stay ineligible, in one run', async () => {
    await seedCrowdedWindow(100);

    expect(await runLogbookArrivalSweep(fakeBoss(), SWEEP_NOW)).toEqual({
      candidates: NEWER_LINKS + 1,
      pushed: 1,
      failures: 0,
      deferred: 0,
    });
    expect(await pushedMarks()).toEqual([ELIGIBLE]);
  });

  it('resumes where a run ran out of flag-check budget, and pushes on the second run', async () => {
    await seedCrowdedWindow(0);
    // Every flag answer costs 10 ms of a fake clock: an 800 ms budget buys 80 answers a run.
    let clockMs = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
    vi.mocked(logbookImportOnboardingFlag.isEnabledFor).mockImplementation(async (userId) => {
      clockMs += 10;
      return userId === ELIGIBLE;
    });

    const first = await runLogbookArrivalSweep(fakeBoss(), SWEEP_NOW, { flagCheckBudgetMs: 800 });
    expect(first).toEqual({
      candidates: 81,
      pushed: 0,
      failures: 0,
      // The 81st newer link onwards, and the eligible one behind them.
      deferred: NEWER_LINKS - 80 + 1,
      resumeAfter: { source: 'linked', createdAt: expect.any(String), id: expect.any(String) },
    });
    expect(await pushedMarks()).toEqual([]);

    const second = await runLogbookArrivalSweep(fakeBoss(), SWEEP_NOW, {
      flagCheckBudgetMs: 800,
      resumeAfter: first.resumeAfter,
    });
    expect(second).toEqual({ candidates: NEWER_LINKS - 80 + 1, pushed: 1, failures: 0, deferred: 0 });
    expect(await pushedMarks()).toEqual([ELIGIBLE]);
  });

  it('stops before the run budget and leaves every unexamined candidate for the next run', async () => {
    await seedCrowdedWindow(NEWER_LINKS);

    expect(await runLogbookArrivalSweep(fakeBoss(), SWEEP_NOW, { runBudgetMs: 0 })).toEqual({
      candidates: 1,
      pushed: 0,
      failures: 0,
      deferred: NEWER_LINKS + 1,
    });
    expect(await runLogbookArrivalSweep(fakeBoss(), SWEEP_NOW)).toMatchObject({ pushed: 1, deferred: 0 });
  });
});
