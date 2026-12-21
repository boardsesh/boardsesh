/**
 * `myContributionHistory` reads one UTC month at a time (#8409): a page groups
 * only the months it needs, newest first, and skips empty months with one
 * index probe, so its cost follows the page, not the climber's whole ledger.
 * An active week sits in the month of its Monday, wherever its row was earned.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ContributionHistoryPage } from '@boardsesh/shared-schema/generated';

vi.mock('../referral-floor', () => ({ countedReferralSignups: async () => 0 }));
vi.mock('../history-groups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../history-groups')>();
  return { ...actual, readMonthGroups: vi.fn(actual.readMonthGroups) };
});

import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import { __resetContributionPointsFlagForTests } from '../../../../services/contribution-points/read-flag';
import { readMonthGroups } from '../history-groups';
import { contributionQueries } from '../queries';
import {
  clearReadFixtures,
  contextFor,
  EARNER,
  insertLedgerRows,
  READABLE_CLIMBS,
  removeReadFixtures,
  seedReadAccountsAndClimbs,
} from './ledger-seed';

/** One setting group per day: three in November, two in October, two in July, none between. */
const SETTING_DAYS = ['2026-11-09', '2026-11-05', '2026-11-03', '2026-10-20', '2026-10-10', '2026-07-14', '2026-07-04'];

const monthsRead = () =>
  vi.mocked(readMonthGroups).mock.calls.map(([request]) => request.window.start.toISOString().slice(0, 7));

async function readPage(after: string | null | undefined): Promise<ContributionHistoryPage> {
  vi.mocked(readMonthGroups).mockClear();
  const page = await contributionQueries.myContributionHistory(undefined, { first: 2, after }, contextFor(EARNER));
  if (!page) {
    throw new Error('expected a history page');
  }
  return page;
}

beforeAll(async () => {
  await setupWorkerDatabase();
  await seedReadAccountsAndClimbs();
});

beforeEach(async () => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
  __resetContributionPointsFlagForTests();
  await seedReadAccountsAndClimbs();
  await clearReadFixtures();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await removeReadFixtures();
});

describe('myContributionHistory month windows', () => {
  it('reads only the months each page needs, and never an empty month', async () => {
    await insertLedgerRows(
      SETTING_DAYS.map((day) => ({
        kind: 'setting_early' as const,
        climbUuid: READABLE_CLIMBS[0],
        earnedAt: new Date(`${day}T12:00:00Z`),
      })),
    );

    const first = await readPage(null);
    expect(first.groups.map((group) => group.period)).toEqual(['2026-11-09', '2026-11-05']);
    expect(monthsRead()).toEqual(['2026-11']);

    const second = await readPage(first.cursor);
    expect(second.groups.map((group) => group.period)).toEqual(['2026-11-03', '2026-10-20']);
    expect(monthsRead()).toEqual(['2026-11', '2026-10']);

    const third = await readPage(second.cursor);
    expect(third.groups.map((group) => group.period)).toEqual(['2026-10-10', '2026-07-14']);
    expect(monthsRead()).toEqual(['2026-10', '2026-07']);

    const last = await readPage(third.cursor);
    expect(last.groups.map((group) => group.period)).toEqual(['2026-07-04']);
    expect([last.hasMore, last.cursor]).toEqual([false, null]);
    expect(monthsRead()).toEqual(['2026-07']);
  });

  it('files an active week under the month of its Monday, and still finds that month', async () => {
    await insertLedgerRows([
      // Tuesday 1 December: the week of Monday 30 November. No row has a December period.
      {
        kind: 'climb_participation',
        climbUuid: READABLE_CLIMBS[0],
        earnedAt: new Date('2026-12-01T09:00:00Z'),
        points: 5,
        factAngle: 40,
      },
      // Sunday 1 November: the week of Monday 26 October, read with October.
      { kind: 'climb_participation', climbUuid: null, earnedAt: new Date('2026-11-01T09:00:00Z'), points: 5 },
      { kind: 'setting_early', climbUuid: READABLE_CLIMBS[0], earnedAt: new Date('2026-10-20T12:00:00Z') },
    ]);

    const first = await readPage(null);
    expect(first.groups.map((group) => [group.period, group.periodKind])).toEqual([
      ['2026-11-30', 'week'],
      ['2026-10-26', 'week'],
    ]);
    expect(monthsRead()).toEqual(['2026-11', '2026-10']);

    const last = await readPage(first.cursor);
    expect(last.groups.map((group) => [group.period, group.periodKind])).toEqual([['2026-10-20', 'day']]);
    expect(monthsRead()).toEqual(['2026-10']);
  });

  it('reads no month at all for a climber with no history', async () => {
    const page = await readPage(null);
    expect(page).toEqual({ groups: [], cursor: null, hasMore: false });
    expect(monthsRead()).toEqual([]);
  });
});
