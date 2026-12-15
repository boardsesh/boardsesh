import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { boardClimbAliases, boardseshTicks, contentPrivacy, notifications } from '@boardsesh/db/schema';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db/client';
import { readYearRecapActivity, readYearRecapStanding } from '../services/year-recap-push/activity';
import { __resetYearRecapPushFlagForTests } from '../services/year-recap-push/flag';
import { yearRecapPushCopy, yearRecapPushTarget } from '../services/year-recap-push/push';
import { countYearRecapPushAudience, recordYearRecapCheck } from '../services/year-recap-push/standing';
import { enqueueYearRecapPush } from '../services/year-recap-push/sweep';
import { ensureLogbookImportTables, insertClimb, insertTicks, removeLogbookFixtures } from './logbook-import-fixtures';
import { profileSummaryFor } from './helpers/profile-summary-fixture';
import {
  CLIMB_PREFIX,
  climbUuid,
  climberWithYear,
  fakeBoss,
  insertClimbPool,
  yearRecapNotices,
} from './year-recap-push-fixtures';

/**
 * What the year recap push counts and says (docs/product/year-recap-push.md):
 * the same sends and climbing days the year recap shows, the dry run's count,
 * the copy, and the delivery's recheck.
 */

const PREFIX = 'yrp-activity-';
const climber = (name: string) => `${PREFIX}${name}`;
const DECEMBER = new Date('2026-12-20T20:00:00.000Z');
const ALIAS = `${CLIMB_PREFIX}merged-away`;
const MOON_CLIMB = `${CLIMB_PREFIX}moon`;

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
  await insertClimbPool();
  await insertClimb(MOON_CLIMB, 'moonboard');
  await db
    .insert(boardClimbAliases)
    .values({ boardType: 'kilter', aliasUuid: ALIAS, canonicalUuid: climbUuid(0), source: 'backfill' });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  __resetYearRecapPushFlagForTests();
  await removeLogbookFixtures(PREFIX);
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
  await db.delete(boardClimbAliases).where(eq(boardClimbAliases.aliasUuid, ALIAS));
  await removeLogbookFixtures(CLIMB_PREFIX);
});

/**
 * A year with every rule in it: repeats, a flash, attempts on their own day,
 * an Aurora import, a merged climb under its old uuid, a send only the climber
 * sees, a day-precision MoonBoard import and a send in 2025.
 */
async function mixedYear(userId: string): Promise<void> {
  await climberWithYear(userId, DECEMBER, { sends: 14, attempts: 3 });
  const onlyMe = randomUUID();
  await insertTicks(userId, [
    // Sent again: still 14 climbs.
    { climbUuid: climbUuid(3), climbedAt: new Date('2026-08-01T18:00:00Z') },
    { climbUuid: climbUuid(20), status: 'flash', climbedAt: new Date('2026-08-02T18:00:00Z') },
    { climbUuid: climbUuid(21), origin: 'aurora_pull', climbedAt: new Date('2026-08-03T18:00:00Z') },
    // climbUuid(0) under the uuid it had before a merge: the same climb.
    { climbUuid: ALIAS, climbedAt: new Date('2026-08-04T18:00:00Z') },
    { climbUuid: climbUuid(22), status: 'attempt', climbedAt: new Date('2026-08-05T18:00:00Z') },
    {
      climbUuid: MOON_CLIMB,
      boardType: 'moonboard',
      origin: 'moonboard_import',
      climbedAt: new Date('2026-08-06T12:00:00Z'),
    },
    { climbUuid: climbUuid(23), climbedAt: new Date('2025-08-01T18:00:00Z') },
  ]);
  const [tick] = await db
    .insert(boardseshTicks)
    .values({
      uuid: onlyMe,
      userId,
      boardType: 'kilter',
      climbUuid: climbUuid(24),
      angle: 40,
      status: 'send',
      attemptCount: 1,
      climbedAt: '2026-08-07 18:00:00',
    })
    .returning({ uuid: boardseshTicks.uuid });
  await db
    .insert(contentPrivacy)
    .values({ entityType: 'tick', entityId: tick.uuid, ownerId: userId, audience: 'only_me' });
}

describe('readYearRecapActivity', () => {
  it('counts sends and climbing days as the year recap does', async () => {
    const userId = climber('parity');
    await mixedYear(userId);

    const activity = await readYearRecapActivity(userId, 2026);
    const { yearRecap } = await profileSummaryFor(userId, { period: 'year', year: 2026, timeZone: 'UTC' }, userId);

    expect(yearRecap?.status).toBe('ready');
    // 14 climbs + the flash + the import + MoonBoard + the only-me send; the repeat and the alias add none.
    expect(activity).toMatchObject({ sends: 18, climbingDays: 21 });
    expect(activity.sends).toBe(yearRecap?.sends);
    expect(activity.climbingDays).toBe(yearRecap?.recap?.totals.climbingDays);
  });

  it('never counts more than the recap shows, in any time zone', async () => {
    const userId = climber('edges');
    await climberWithYear(userId, DECEMBER, { sends: 12 });
    // In 2026 in UTC, still 2025 west of it; in 2026 in UTC, already 2027 east of it.
    await insertTicks(userId, [
      { climbUuid: climbUuid(40), climbedAt: new Date('2026-01-01T05:00:00Z') },
      { climbUuid: climbUuid(41), climbedAt: new Date('2026-12-31T20:00:00Z') },
    ]);
    const activity = await readYearRecapActivity(userId, 2026);

    expect(activity.sends).toBe(12);
    for (const timeZone of ['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12', 'America/Los_Angeles', 'Australia/Sydney']) {
      const { yearRecap } = await profileSummaryFor(userId, { period: 'year', year: 2026, timeZone }, userId);
      expect(yearRecap?.sends).toBeGreaterThanOrEqual(activity.sends);
    }
  });
});

describe('the usual hour', () => {
  /** Ten timed ticks: `atEighteen` at 18:00 UTC, the rest at 07:00 UTC. */
  async function timedYear(userId: string, atEighteen: number): Promise<void> {
    await climberWithYear(userId, DECEMBER, { sends: 12, origin: 'aurora_pull' });
    await insertTicks(
      userId,
      Array.from({ length: 10 }, (_, index) => ({
        climbUuid: climbUuid(30 + index),
        status: 'attempt' as const,
        climbedAt: new Date(Date.UTC(2026, 9, 1 + index, index < atEighteen ? 18 : 7, 25)),
      })),
    );
  }

  it('reads the most common UTC hour of native ticks, the later one on a tie', async () => {
    await timedYear(climber('mode'), 6);
    expect(await readYearRecapStanding(climber('mode'), 2026, 10)).toEqual({ sends: 12, sendHourUtc: 18 });
    await timedYear(climber('tie'), 5);
    expect(await readYearRecapStanding(climber('tie'), 2026, 10)).toMatchObject({ sendHourUtc: 18 });
    await timedYear(climber('morning'), 4);
    expect(await readYearRecapStanding(climber('morning'), 2026, 10)).toMatchObject({ sendHourUtc: 7 });
  });

  it('ignores imports and day-only ticks, and trusts no hour under ten timed ticks', async () => {
    const userId = climber('untimed');
    // 12 Aurora sends at 18:00 and a MoonBoard import at noon: no time to trust.
    await climberWithYear(userId, DECEMBER, { sends: 12, origin: 'aurora_pull' });
    await insertTicks(userId, [
      {
        climbUuid: MOON_CLIMB,
        boardType: 'moonboard',
        origin: 'moonboard_import',
        climbedAt: new Date('2026-08-06T12:00:00Z'),
      },
      ...Array.from({ length: 9 }, (_, index) => ({
        climbUuid: climbUuid(30 + index),
        climbedAt: new Date(Date.UTC(2026, 9, 1 + index, 7)),
      })),
    ]);
    const reading = await readYearRecapActivity(userId, 2026);
    expect(reading.hourCounts[7]).toBe(9);
    expect(reading.hourCounts.reduce((sum, count) => sum + count, 0)).toBe(9);
    expect(await readYearRecapStanding(userId, 2026, 10)).toMatchObject({ sendHourUtc: null });
    // A native tick logged for a day, not an instant, adds no hour either.
    await db.insert(boardseshTicks).values({
      uuid: randomUUID(),
      userId,
      boardType: 'kilter',
      climbUuid: climbUuid(45),
      angle: 40,
      status: 'send',
      attemptCount: 1,
      climbedAt: '2026-10-20 07:00:00',
      reportingTimePrecision: 'day',
      reportingClimbedAt: '2026-10-20 07:00:00',
      reportingDate: '2026-10-20',
    });
    expect((await readYearRecapActivity(userId, 2026)).hourCounts[7]).toBe(9);
  });
});

describe('countYearRecapPushAudience', () => {
  const hours = (byHour: Record<number, number>) => Array.from({ length: 24 }, (_, hour) => byHour[hour] ?? 0);

  it('counts climbers past the bar with a live phone and no claim, by hour, and names nobody', async () => {
    await climberWithYear(climber('a-49'), DECEMBER, { sends: 49 });
    await climberWithYear(climber('b-50'), DECEMBER, { sends: 50 });
    await climberWithYear(climber('c-60'), DECEMBER, { sends: 60, hourUtc: 6 });
    await climberWithYear(climber('d-no-phone'), DECEMBER, { sends: 60, phone: 'none' });
    await climberWithYear(climber('e-imported'), DECEMBER, { sends: 60, origin: 'json_import' });

    expect(await countYearRecapPushAudience(2026, 50, DECEMBER, undefined, 2)).toEqual({
      eligible: 3,
      byHourUtc: hours({ 6: 1, 18: 1 }),
      fallback: 1,
    });
    expect(await countYearRecapPushAudience(2026, 49, DECEMBER)).toMatchObject({ eligible: 4 });
    await recordYearRecapCheck(climber('c-60'), 2026, DECEMBER, { sends: 60, sendHourUtc: 6 });
    await enqueueYearRecapPush(fakeBoss().boss, climber('c-60'), 2026, DECEMBER);
    expect(await countYearRecapPushAudience(2026, 50, DECEMBER)).toMatchObject({ eligible: 2 });
    expect(await countYearRecapPushAudience(2025, 50, DECEMBER)).toMatchObject({ eligible: 0 });
  });

  it('counts inside a read-only snapshot, as the dry-run script reads it', async () => {
    await climberWithYear(climber('f-55'), DECEMBER, { sends: 55 });
    const counted = await db.transaction((transaction) => countYearRecapPushAudience(2026, 50, DECEMBER, transaction), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    expect(counted).toEqual({ eligible: 1, byHourUtc: hours({ 18: 1 }), fallback: 0 });
  });
});

describe('parseAudienceArgs', () => {
  it('takes a year and a bar, defaulting to the year a push today would name', async () => {
    const { parseAudienceArgs } = await import('../scripts/year-recap-push-audience');
    expect(parseAudienceArgs(['--year', '2026', '--min-sends', '80'])).toEqual({
      year: 2026,
      minSends: 80,
      allowPrimary: false,
    });
    expect(parseAudienceArgs(['--allow-primary'], new Date('2027-01-05T00:00:00Z'))).toMatchObject({
      year: 2026,
      allowPrimary: true,
    });
    expect(parseAudienceArgs([], new Date('2027-06-05T00:00:00Z')).year).toBe(2026);
    expect(parseAudienceArgs(['--min-sends', '4']).minSends).toBe(10);
    expect(() => parseAudienceArgs(['--year'])).toThrow();
    expect(() => parseAudienceArgs(['--user', 'someone'])).toThrow();
  });

  it('prints counts per UTC hour and the fallback, never an id', async () => {
    const { formatAudience } = await import('../scripts/year-recap-push-audience');
    const byHourUtc = Array.from({ length: 24 }, () => 0);
    byHourUtc[6] = 2;
    byHourUtc[18] = 5;
    expect(
      formatAudience({ year: 2026, minSends: 50, allowPrimary: false }, { eligible: 8, byHourUtc, fallback: 1 }),
    ).toBe('[year-recap-push-audience] year=2026 minSends=50 eligible=8 fallback19-22=1 byHourUtc: 06:00=2 18:00=5\n');
  });
});

describe('yearRecapPushCopy', () => {
  it('names the year and counts sends and days', () => {
    expect(yearRecapPushCopy('en-US', 2026, { sends: 64, climbingDays: 38 })).toEqual({
      title: 'Your 2026 on the wall is ready',
      body: '64 sends over 38 days, month by month.',
    });
    expect(yearRecapPushCopy('en-US', 2026, { sends: 1, climbingDays: 1 }).body).toBe(
      '1 send over 1 day, month by month.',
    );
  });

  it('fills every locale, falling back to English', () => {
    for (const locale of ['es', 'fr', 'de', 'it', 'zh-CN', 'pt-BR']) {
      const { title, body } = yearRecapPushCopy(locale, 2026, { sends: 64, climbingDays: 38 });
      expect(title).toContain('2026');
      expect(body).toContain('64');
      expect(body).toContain('38');
      expect(`${title}${body}`).not.toContain('{{');
    }
    expect(yearRecapPushCopy('pt-BR', 2026, { sends: 2, climbingDays: 2 }).title).toBe(
      'Your 2026 on the wall is ready',
    );
  });
});

describe('yearRecapPushTarget', () => {
  /** A climber with `sends` sends, claimed and queued at DECEMBER. */
  async function queued(name: string, sends: number) {
    const userId = await climberWithYear(climber(name), DECEMBER, { sends });
    await recordYearRecapCheck(userId, 2026, DECEMBER, { sends, sendHourUtc: 18 });
    await enqueueYearRecapPush(fakeBoss().boss, userId, 2026, DECEMBER);
    const [notice] = await yearRecapNotices(userId);
    return { userId, notice };
  }
  const SOON = new Date(DECEMBER.getTime() + 60_000);

  it("sends the climber's own counts with the flag on, and nothing once it is off", async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');
    const { userId, notice } = await queued('target', 50);

    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, SOON)).toEqual({
      copy: { title: 'Your 2026 on the wall is ready', body: '50 sends over 50 days, month by month.' },
      data: {
        type: 'follow',
        userId: '',
        notificationType: 'year_recap_ready',
        notificationUuid: notice.uuid,
        recapYear: '2026',
      },
    });
    expect(await yearRecapPushTarget(notice.uuid, climber('someone-else'), 'en-US', db, SOON)).toBeNull();

    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push=false');
    __resetYearRecapPushFlagForTests();
    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, SOON)).toBeNull();
  });

  it('throws while PostHog does not answer, so the delivery retries instead of being dropped', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');
    const { userId, notice } = await queued('outage', 50);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('unreachable');
      }),
    );
    __resetYearRecapPushFlagForTests();
    try {
      await expect(yearRecapPushTarget(notice.uuid, userId, 'en-US', db, SOON)).rejects.toThrow(
        'YEAR_RECAP_PUSH_FLAG_UNANSWERED',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('drops a push held up past its hour or the window, rather than sending it late', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');
    const { userId, notice } = await queued('late', 50);
    const hoursLater = (hours: number) => new Date(DECEMBER.getTime() + hours * 3_600_000);

    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, hoursLater(2.9))).not.toBeNull();
    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, hoursLater(3.1))).toBeNull();
    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, new Date('2027-02-01T00:30:00Z'))).toBeNull();
  });

  it('skips a year that fell under the bar, or has no story left to play', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');
    const { userId, notice } = await queued('emptied', 50);
    const [oneSend] = await db
      .select({ uuid: boardseshTicks.uuid })
      .from(boardseshTicks)
      .where(eq(boardseshTicks.userId, userId))
      .limit(1);
    await db.delete(boardseshTicks).where(eq(boardseshTicks.uuid, oneSend.uuid));
    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, SOON)).toBeNull();

    await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, userId));
    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US', db, SOON)).toBeNull();
    // The notice stays: the climber is not offered the push again this year.
    expect(await db.select().from(notifications).where(eq(notifications.uuid, notice.uuid))).toHaveLength(1);
  });
});
