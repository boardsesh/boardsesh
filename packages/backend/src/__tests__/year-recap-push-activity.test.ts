import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { boardClimbAliases, boardseshTicks, contentPrivacy, notifications } from '@boardsesh/db/schema';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db } from '../db/client';
import { countYearRecapPushAudience, readYearRecapActivity } from '../services/year-recap-push/activity';
import { __resetYearRecapPushFlagForTests } from '../services/year-recap-push/flag';
import { yearRecapPushCopy, yearRecapPushTarget } from '../services/year-recap-push/push';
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
    expect(activity).toEqual({ sends: 18, climbingDays: 21 });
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

describe('countYearRecapPushAudience', () => {
  it('counts climbers past the bar with a live phone and no claim, and names nobody', async () => {
    await climberWithYear(climber('a-49'), DECEMBER, { sends: 49 });
    await climberWithYear(climber('b-50'), DECEMBER, { sends: 50 });
    await climberWithYear(climber('c-60'), DECEMBER, { sends: 60 });
    await climberWithYear(climber('d-no-phone'), DECEMBER, { sends: 60, phone: 'none' });

    expect(await countYearRecapPushAudience(2026, 50, DECEMBER, undefined, 2)).toBe(2);
    expect(await countYearRecapPushAudience(2026, 49, DECEMBER)).toBe(3);
    await enqueueYearRecapPush(fakeBoss().boss, climber('c-60'), 2026, DECEMBER);
    expect(await countYearRecapPushAudience(2026, 50, DECEMBER)).toBe(1);
    expect(await countYearRecapPushAudience(2025, 50, DECEMBER)).toBe(0);
  });

  it('counts inside a read-only snapshot, as the dry-run script reads it', async () => {
    await climberWithYear(climber('e-55'), DECEMBER, { sends: 55 });
    const counted = await db.transaction((transaction) => countYearRecapPushAudience(2026, 50, DECEMBER, transaction), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    expect(counted).toBe(1);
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
  it("sends the climber's own counts with the flag on, and nothing once it is off", async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');
    const userId = await climberWithYear(climber('target'), DECEMBER, { sends: 50 });
    await enqueueYearRecapPush(fakeBoss().boss, userId, 2026, DECEMBER);
    const [notice] = await yearRecapNotices(userId);

    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US')).toEqual({
      copy: { title: 'Your 2026 on the wall is ready', body: '50 sends over 50 days, month by month.' },
      data: {
        type: 'follow',
        userId: '',
        notificationType: 'year_recap_ready',
        notificationUuid: notice.uuid,
        recapYear: '2026',
      },
    });
    expect(await yearRecapPushTarget(notice.uuid, climber('someone-else'), 'en-US')).toBeNull();

    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push=false');
    __resetYearRecapPushFlagForTests();
    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US')).toBeNull();
  });

  it('skips a year that no longer has a story to play', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'year-recap-push');
    const userId = await climberWithYear(climber('emptied'), DECEMBER, { sends: 50 });
    await enqueueYearRecapPush(fakeBoss().boss, userId, 2026, DECEMBER);
    const [notice] = await yearRecapNotices(userId);
    await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, userId));

    expect(await yearRecapPushTarget(notice.uuid, userId, 'en-US')).toBeNull();
    // The notice stays: the climber is not offered the push again this year.
    expect(await db.select().from(notifications).where(eq(notifications.uuid, notice.uuid))).toHaveLength(1);
  });
});
