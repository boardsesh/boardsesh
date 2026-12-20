import { beforeAll, describe, expect, it } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { ALL_TIME, insertClimb, insertTick, insertUsers, profileSummaryFor } from './helpers/profile-summary-fixture';

/**
 * `profileSummary`'s year recap against real rows: what the yearly story and
 * its share card read. It rides the year scope's summary, so it counts what
 * that reader may see, keeps the import answer the owner's alone, never puts a
 * community-hidden climb forward and gives only a count under the line.
 */

const OWNER = 'year-recap-owner';
const FRIEND = 'year-recap-friend';
const PRIVATE_OWNER = 'year-recap-private';
const LOS_ANGELES = 'America/Los_Angeles';
const HIDDEN = 'yr-hidden';
const ONLY_ME = 'yr-t-only-me';

const year = (value: number, extra: Record<string, unknown> = {}) => ({
  period: 'year' as const,
  year: value,
  timeZone: LOS_ANGELES,
  ...extra,
});

beforeAll(async () => {
  await insertUsers(OWNER, FRIEND, PRIVATE_OWNER);
  await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_OWNER, isPrivate: true });

  // Twelve Kilter sends in 2025, one a month on the 10th, Los Angeles evening, grades rising.
  for (let index = 0; index < 12; index += 1) {
    const month = String(index + 1).padStart(2, '0');
    await insertClimb(`yr-kilter-${index}`);
    await insertTick(`yr-t-kilter-${index}`, OWNER, `yr-kilter-${index}`, {
      difficulty: 14 + index,
      climbedAt: `2025-${month}-11 03:00:00`,
    });
    await insertTick(`yr-t-private-${index}`, PRIVATE_OWNER, `yr-kilter-${index}`, {
      climbedAt: `2025-${month}-11 03:00:00`,
    });
  }
  // Two Tension sends, one of them an Aurora import.
  await insertClimb('yr-tension-a', { boardType: 'tension', layoutId: 9 });
  await insertClimb('yr-tension-b', { boardType: 'tension', layoutId: 9 });
  await insertTick('yr-t-tension-a', OWNER, 'yr-tension-a', {
    boardType: 'tension',
    difficulty: 20,
    climbedAt: '2025-06-20 03:00:00',
  });
  await insertTick('yr-t-tension-b', OWNER, 'yr-tension-b', {
    boardType: 'tension',
    difficulty: 19,
    origin: 'aurora_pull',
    auroraType: 'ascents',
    auroraId: 'yr-aurora',
    auroraSyncedAt: null,
    climbedAt: '2025-06-21 03:00:00',
  });
  // The hardest of the year, on a climb the community hid: counted, never put forward.
  await insertClimb(HIDDEN, { isHidden: true });
  await insertTick('yr-t-hidden', OWNER, HIDDEN, { difficulty: 30, climbedAt: '2025-08-01 03:00:00' });
  // One send only its climber sees.
  await insertClimb('yr-only-me');
  await insertTick(ONLY_ME, OWNER, 'yr-only-me', { climbedAt: '2025-09-01 03:00:00' });
  await db
    .insert(dbSchema.contentPrivacy)
    .values({ entityType: 'tick', entityId: ONLY_ME, ownerId: OWNER, audience: 'only_me' });
  // Nine sends in 2024: under the line.
  for (let index = 0; index < 9; index += 1) {
    await insertTick(`yr-t-2024-${index}`, OWNER, `yr-kilter-${index}`, {
      climbedAt: `2024-0${index + 1}-11 03:00:00`,
    });
  }
});

describe('profileSummary year recap', () => {
  it('is null unless the scope asks for a year', async () => {
    for (const input of [ALL_TIME, { period: 'month' as const, month: '2025-06', timeZone: LOS_ANGELES }]) {
      expect((await profileSummaryFor(OWNER, input, OWNER)).yearRecap).toBeNull();
    }
  });

  it('gives the owner the whole year: months, boards, days and grades that add up', async () => {
    const { yearRecap } = await profileSummaryFor(OWNER, year(2025), OWNER);

    expect(yearRecap).toMatchObject({ year: 2025, status: 'ready', sends: 16 });
    const recap = yearRecap!.recap!;
    expect(recap.totals).toMatchObject({ sends: 16, hasImportedTicks: true });
    expect(recap.months).toHaveLength(12);
    expect(recap.months.reduce((total, entry) => total + entry.sends, 0)).toBe(16);
    expect(recap.months[5]).toEqual({ month: '2025-06', sends: 3, climbingDays: 3 });
    expect(recap.boards).toEqual([
      { boardType: 'kilter', sends: 14 },
      { boardType: 'tension', sends: 2 },
    ]);
    expect(recap.topBoard).toEqual({
      boardType: 'kilter',
      layoutId: 1,
      sends: 14,
      climbingDays: 14,
      angle: 40,
      everySendAtAngle: true,
      others: [{ boardType: 'tension', layoutId: 9, sends: 2 }],
    });
    expect(recap.climbedDates).toHaveLength(16);
    expect(recap.climbedDates[0]).toBe('2025-01-10');
    expect(recap.grades.reduce((total, row) => total + row.sends, 0)).toBe(16);
    expect(recap.grades[0]).toMatchObject({ difficulty: 30, sends: 1 });
  });

  it('puts three distinct climbs forward, never the one the community hid', async () => {
    const { yearRecap } = await profileSummaryFor(OWNER, year(2025), FRIEND);
    const topSends = yearRecap!.recap!.topSends;

    expect(topSends.map((send) => send.climbUuid)).toEqual(['yr-kilter-11', 'yr-kilter-10', 'yr-kilter-9']);
    expect(topSends[0]).toMatchObject({ boardType: 'kilter', difficulty: 25, frames: 'p1r12p2r13-yr-kilter-11' });
    // Still counted: the hardest grade row is the hidden climb's.
    expect(yearRecap!.recap!.grades[0]).toMatchObject({ difficulty: 30 });
  });

  it('counts what a visitor may see, and keeps the import answer the owner’s', async () => {
    const { yearRecap } = await profileSummaryFor(OWNER, year(2025), FRIEND);

    expect(yearRecap?.sends).toBe(15);
    expect(yearRecap?.recap?.totals.hasImportedTicks).toBeNull();
    expect(yearRecap?.recap?.topBoard).toMatchObject({ boardType: 'kilter', sends: 13 });
  });

  it('narrows to one board with the scope', async () => {
    const tension = await profileSummaryFor(OWNER, year(2025, { boardType: 'tension' }), OWNER);
    expect(tension.yearRecap).toEqual({ year: 2025, status: 'belowThreshold', sends: 2, recap: null });

    const kilter = await profileSummaryFor(OWNER, year(2025, { boardType: 'kilter' }), OWNER);
    expect(kilter.yearRecap?.recap?.boards).toEqual([{ boardType: 'kilter', sends: 14 }]);
  });

  it('gives only the count under ten sends, and zero for a year with none', async () => {
    expect((await profileSummaryFor(OWNER, year(2024), OWNER)).yearRecap).toEqual({
      year: 2024,
      status: 'belowThreshold',
      sends: 9,
      recap: null,
    });
    // No sends falls the scope back to all time; the year asked for still answers.
    const empty = await profileSummaryFor(OWNER, year(2023), OWNER);
    expect(empty.scope.fellBackToAllTime).toBe(true);
    expect(empty.yearRecap).toEqual({ year: 2023, status: 'belowThreshold', sends: 0, recap: null });
  });

  it('reads a private profile like its month: the owner sees the year, a stranger nothing', async () => {
    expect((await profileSummaryFor(PRIVATE_OWNER, year(2025), PRIVATE_OWNER)).yearRecap).toMatchObject({
      status: 'ready',
      sends: 12,
    });
    for (const viewer of [FRIEND, null]) {
      expect((await profileSummaryFor(PRIVATE_OWNER, year(2025), viewer)).yearRecap).toEqual({
        year: 2025,
        status: 'belowThreshold',
        sends: 0,
        recap: null,
      });
    }
  });
});
