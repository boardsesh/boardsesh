import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { userLogbookImportOffers } from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  decideLogbookImportOfferBeforeFirstBoard,
  getLogbookImportOffer,
  getLogbookImportOfferBeforeFirstBoard,
  recordLogbookImportOfferEvent,
  type LogbookImportOfferFacts,
} from '../services/logbook-import/offer';
import {
  DAY_MS,
  NOW,
  daysBefore,
  ensureLogbookImportTables,
  insertClimb,
  insertClimber,
  insertCredential,
  insertMapping,
  insertMoonBoardJob,
  insertTicks,
  removeLogbookFixtures,
  type TickFixture,
} from './logbook-import-fixtures';

/**
 * The "Bring your logbook" offer rules, read against real rows. Each climber
 * sits one step either side of a boundary: 11 vs 12 ticks, 60 days since the
 * first tick, 5 climbing days, a 7-day-old account, and every guard.
 */

const PREFIX = 'lbi-offer-';
const CLIMB = `${PREFIX}climb`;
const SPRAY_CLIMB = `${PREFIX}spray-climb`;
const MINUTE_MS = 60 * 1000;

type ClimberShape = {
  accountCreatedAt: Date;
  tickCount: number;
  /** The first tick, days before NOW. Later ticks fall on 0..climbingDays-2 days before NOW. */
  firstTickDaysAgo?: number;
  /** Exact time of the first tick; overrides firstTickDaysAgo. */
  firstTickAt?: Date;
  climbingDays?: number;
  boardType?: string;
};

async function createClimber(name: string, shape: ClimberShape): Promise<string> {
  const userId = `${PREFIX}${name}`;
  await insertClimber(userId, shape.accountCreatedAt);
  const boardType = shape.boardType ?? 'kilter';
  const climbUuid = boardType === 'kilter' ? CLIMB : SPRAY_CLIMB;
  const climbingDays = Math.max(1, shape.climbingDays ?? 1);
  const firstTickAt = shape.firstTickAt ?? daysBefore(shape.firstTickDaysAgo ?? 1);
  const ticks: TickFixture[] = [];
  for (let index = 0; index < shape.tickCount; index += 1) {
    // Day 0 is the first tick's day, minutes apart. Day N (N ≥ 1) is N-1 days
    // before NOW, a few hours at most earlier than noon, so each is its own date.
    const dayIndex = index % climbingDays;
    const climbedAt =
      dayIndex === 0
        ? new Date(firstTickAt.getTime() + index * MINUTE_MS)
        : new Date(daysBefore(dayIndex - 1).getTime() - index * MINUTE_MS);
    ticks.push({ climbUuid, boardType, climbedAt, status: index % 3 === 0 ? 'attempt' : 'send' });
  }
  await insertTicks(userId, ticks);
  return userId;
}

const OLD_ACCOUNT = daysBefore(120);

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(CLIMB, 'kilter');
  await insertClimb(SPRAY_CLIMB, 'spray');
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
});

describe('FEW_TICKS', () => {
  it('offers at 11 ticks', async () => {
    const userId = await createClimber('eleven', { accountCreatedAt: OLD_ACCOUNT, tickCount: 11 });
    const offer = await getLogbookImportOffer(userId, null, NOW);
    expect(offer).toMatchObject({ audience: 'FEW_TICKS', boardType: 'kilter', tickCount: 11, sendCount: 7 });
    expect(offer?.firstClimbedAt).toBe(daysBefore(1).toISOString());
  });

  it('does not offer at 12 ticks', async () => {
    const userId = await createClimber('twelve', { accountCreatedAt: OLD_ACCOUNT, tickCount: 12 });
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });
});

describe('STARTED_FROM_ZERO', () => {
  it('offers when the first tick is exactly 60 days old and the climber logged 5 days', async () => {
    const userId = await createClimber('sixty-five', {
      accountCreatedAt: OLD_ACCOUNT,
      tickCount: 30,
      firstTickAt: daysBefore(60),
      climbingDays: 5,
    });
    expect(await getLogbookImportOffer(userId, null, NOW)).toMatchObject({
      audience: 'STARTED_FROM_ZERO',
      tickCount: 30,
    });
  });

  it('waits while the first tick is a minute short of 60 days', async () => {
    const userId = await createClimber('fifty-nine', {
      accountCreatedAt: OLD_ACCOUNT,
      tickCount: 30,
      firstTickAt: new Date(daysBefore(60).getTime() + MINUTE_MS),
      climbingDays: 5,
    });
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('needs 5 climbing days, not 4', async () => {
    const userId = await createClimber('four-days', {
      accountCreatedAt: OLD_ACCOUNT,
      tickCount: 30,
      firstTickDaysAgo: 90,
      climbingDays: 4,
    });
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });
});

describe('NEW_ACCOUNT', () => {
  it('offers to an account exactly 7 days old, whatever its tick count', async () => {
    const userId = await createClimber('seven-days', { accountCreatedAt: daysBefore(7), tickCount: 40 });
    expect(await getLogbookImportOffer(userId, null, NOW)).toMatchObject({ audience: 'NEW_ACCOUNT', tickCount: 40 });
  });

  it('stops a minute after the 7th day', async () => {
    const accountCreatedAt = new Date(NOW.getTime() - 7 * DAY_MS - MINUTE_MS);
    const userId = await createClimber('seven-days-past', { accountCreatedAt, tickCount: 40 });
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('uses the active board when the climber has no ticks yet', async () => {
    const userId = await createClimber('no-ticks', { accountCreatedAt: daysBefore(1), tickCount: 0 });
    expect(await getLogbookImportOffer(userId, 'moonboard', NOW)).toMatchObject({
      audience: 'NEW_ACCOUNT',
      boardType: 'moonboard',
      tickCount: 0,
      sendCount: 0,
      firstClimbedAt: null,
    });
  });
});

// Asked before a new account's first pick, with no board to name a brand by.
// The ordinary read with no board, as every shipped app sends it, still answers null.
describe('before the first board pick', () => {
  it('offers the audience to a new account with no ticks and no board', async () => {
    const userId = await createClimber('no-board', { accountCreatedAt: daysBefore(1), tickCount: 0 });
    expect(await getLogbookImportOfferBeforeFirstBoard(userId, NOW)).toBe('NEW_ACCOUNT');
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('still offers the branded read to an app that sends a board', async () => {
    const userId = await createClimber('no-board-with-type', { accountCreatedAt: daysBefore(1), tickCount: 0 });
    expect(await getLogbookImportOffer(userId, 'kilter', NOW)).toMatchObject({ boardType: 'kilter' });
  });

  it('keeps the guards: nothing once the offer was shown', async () => {
    const userId = await createClimber('no-board-shown', { accountCreatedAt: daysBefore(1), tickCount: 0 });
    await recordLogbookImportOfferEvent(userId, 'SHOWN', daysBefore(1));
    expect(await getLogbookImportOfferBeforeFirstBoard(userId, NOW)).toBeNull();
  });

  it('offers nothing when the main board has no import path', () => {
    const facts: LogbookImportOfferFacts = {
      accountCreatedAt: daysBefore(1),
      tickCount: 3,
      sendCount: 1,
      climbingDays: 1,
      firstLoggedAt: null,
      firstClimbedAt: null,
      mainBoardType: 'spray',
    };
    expect(decideLogbookImportOfferBeforeFirstBoard(facts, NOW)).toBeNull();
    expect(decideLogbookImportOfferBeforeFirstBoard({ ...facts, mainBoardType: 'tension' }, NOW)).toBe('NEW_ACCOUNT');
    expect(decideLogbookImportOfferBeforeFirstBoard({ ...facts, mainBoardType: null }, NOW)).toBe('NEW_ACCOUNT');
  });
});

describe('guards', () => {
  const newClimber = (name: string) => createClimber(name, { accountCreatedAt: daysBefore(2), tickCount: 3 });

  it('offers to the unguarded control climber', async () => {
    const userId = await newClimber('control');
    expect(await getLogbookImportOffer(userId, null, NOW)).toMatchObject({ audience: 'NEW_ACCOUNT' });
  });

  it('skips a climber with a stored board login', async () => {
    const userId = await newClimber('credential');
    await insertCredential(userId, 'tension', { syncStatus: 'pending' });
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('skips a climber with a board account mapping', async () => {
    const userId = await newClimber('mapping');
    await insertMapping(userId, 'moonboard');
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('skips a climber who asked for a MoonBoard import, even a cancelled one', async () => {
    const userId = await newClimber('moonboard-request');
    await insertMoonBoardJob(userId, { status: 'cancelled' });
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('skips a climber holding any imported tick', async () => {
    const userId = await newClimber('imported');
    await insertTicks(userId, [{ climbUuid: CLIMB, origin: 'json_import', climbedAt: daysBefore(400) }]);
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('skips a climber who already saw the offer', async () => {
    const userId = await newClimber('shown');
    await recordLogbookImportOfferEvent(userId, 'SHOWN', daysBefore(1));
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('skips a board with no import path', async () => {
    const userId = await createClimber('spray', {
      accountCreatedAt: daysBefore(2),
      tickCount: 3,
      boardType: 'spray',
    });
    expect(await getLogbookImportOffer(userId, 'kilter', NOW)).toBeNull();
    const empty = await createClimber('spray-empty', { accountCreatedAt: daysBefore(2), tickCount: 0 });
    expect(await getLogbookImportOffer(empty, 'spray', NOW)).toBeNull();
    expect(await getLogbookImportOffer(empty, null, NOW)).toBeNull();
  });

  it('skips an unknown climber', async () => {
    expect(await getLogbookImportOffer(`${PREFIX}nobody`, 'kilter', NOW)).toBeNull();
  });
});

describe('a logbook longer than one page', () => {
  it('finds an imported tick the oldest page does not hold', async () => {
    const userId = await createClimber('late-import', { accountCreatedAt: daysBefore(2), tickCount: 20 });
    await insertTicks(userId, [{ climbUuid: CLIMB, origin: 'json_import', climbedAt: NOW }]);
    expect(await getLogbookImportOffer(userId, null, NOW)).toBeNull();
  });

  it('counts a first log 60 days old even when its climb date is recent', async () => {
    const userId = await createClimber('old-log-new-date', {
      accountCreatedAt: OLD_ACCOUNT,
      tickCount: 20,
      firstTickDaysAgo: 10,
      climbingDays: 5,
    });
    await insertTicks(userId, [{ climbUuid: CLIMB, climbedAt: NOW, createdAt: daysBefore(61) }]);
    expect(await getLogbookImportOffer(userId, null, NOW)).toMatchObject({
      audience: 'STARTED_FROM_ZERO',
      tickCount: 21,
    });
  });

  it('names the board with the most ticks when the climber also sprays', async () => {
    const mostlySpray = await createClimber('mostly-spray', {
      accountCreatedAt: daysBefore(2),
      tickCount: 14,
      boardType: 'spray',
    });
    await insertTicks(mostlySpray, [{ climbUuid: CLIMB, climbedAt: NOW }]);
    expect(await getLogbookImportOffer(mostlySpray, 'kilter', NOW)).toBeNull();

    const mostlyKilter = await createClimber('mostly-kilter', { accountCreatedAt: daysBefore(2), tickCount: 14 });
    await insertTicks(mostlyKilter, [{ climbUuid: SPRAY_CLIMB, boardType: 'spray', climbedAt: NOW }]);
    expect(await getLogbookImportOffer(mostlyKilter, null, NOW)).toMatchObject({
      audience: 'NEW_ACCOUNT',
      boardType: 'kilter',
      tickCount: 15,
    });
  });
});

describe('recordLogbookImportOfferEvent', () => {
  it('keeps the first SHOWN time and records the answer', async () => {
    const userId = await createClimber('events', { accountCreatedAt: daysBefore(2), tickCount: 0 });
    await recordLogbookImportOfferEvent(userId, 'SHOWN', daysBefore(2));
    await recordLogbookImportOfferEvent(userId, 'SHOWN', NOW);
    await recordLogbookImportOfferEvent(userId, 'DECLINED', NOW);
    await recordLogbookImportOfferEvent(userId, 'STARTED', NOW);
    const [profile] = await db
      .select({
        shownAt: userLogbookImportOffers.shownAt,
        outcome: userLogbookImportOffers.outcome,
      })
      .from(userLogbookImportOffers)
      .where(eq(userLogbookImportOffers.userId, userId));
    expect(profile.shownAt?.toISOString()).toBe(daysBefore(2).toISOString());
    expect(profile.outcome).toBe('started');
  });

  it('creates the offer row for an answer without a SHOWN', async () => {
    const userId = await createClimber('answer-only', { accountCreatedAt: daysBefore(2), tickCount: 0 });
    await recordLogbookImportOfferEvent(userId, 'DECLINED', NOW);
    const [profile] = await db
      .select({ shownAt: userLogbookImportOffers.shownAt, outcome: userLogbookImportOffers.outcome })
      .from(userLogbookImportOffers)
      .where(eq(userLogbookImportOffers.userId, userId));
    expect(profile).toEqual({ shownAt: null, outcome: 'declined' });
  });
});
