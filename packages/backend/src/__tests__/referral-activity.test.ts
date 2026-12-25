import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vite-plus/test';
import { boardClimbEvents, boardseshTicks, userBoards, type NewBoardseshTick } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { readReferralActivity } from '../services/referrals/activity';
import { DAY_MS, insertClimb, insertClimber } from './logbook-import-fixtures';

const signup = new Date('2026-11-01T12:00:00Z');
const day = (offset: number) => new Date(signup.getTime() + offset * DAY_MS);
const read = (userId: string, now = day(60)) => readReferralActivity(userId, signup, now);

async function fixture() {
  const userId = randomUUID();
  const climbUuid = randomUUID();
  await insertClimber(userId, signup);
  await insertClimb(climbUuid, 'kilter');
  const tick = (offset: number, extra: Partial<NewBoardseshTick> = {}): NewBoardseshTick => ({
    uuid: randomUUID(),
    userId,
    climbUuid,
    boardType: 'kilter',
    angle: 40,
    climbedAt: day(offset).toISOString(),
    createdAt: day(offset).toISOString(),
    status: 'send',
    ...extra,
  });
  return { userId, climbUuid, tick };
}

describe('referral activation and retention', () => {
  it('uses native occurrence times, even if an offline attempt arrived after the return', async () => {
    const { userId, tick } = await fixture();
    await db
      .insert(boardseshTicks)
      .values([
        tick(-1),
        tick(0, { origin: 'json_import' }),
        tick(1, { origin: 'aurora_pull' }),
        tick(6, { status: 'attempt', createdAt: day(9).toISOString() }),
        tick(6.999),
        tick(7, { status: 'flash' }),
      ]);
    expect(await read(userId)).toEqual({
      activatedAt: day(6),
      retainedAt: day(7),
      needsReview: false,
    });
  });

  it('uses only displays confirmed in Boardsesh by the controlling user', async () => {
    const { userId, climbUuid, tick } = await fixture();
    const controller = randomUUID();
    await insertClimber(controller, signup);
    const [board] = await db
      .insert(userBoards)
      .values({
        uuid: randomUUID(),
        slug: userId,
        ownerId: userId,
        name: 'Personal board',
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 1,
        setIds: '1',
      })
      .returning({ id: userBoards.id });
    const display = { userId, boardId: board.id, boardType: 'kilter', climbUuid, angle: 40 };
    await db.insert(boardClimbEvents).values([
      { ...display, seq: 1, source: 'kilter', confirmedAt: day(1).toISOString() },
      { ...display, seq: 2, userId: controller, confirmedAt: day(2).toISOString() },
      { ...display, seq: 3, confirmedAt: day(3).toISOString() },
    ]);
    await db.insert(boardseshTicks).values([tick(3), tick(4)]);
    expect(await read(userId)).toMatchObject({ activatedAt: day(3), retainedAt: day(4) });
    expect(await read(controller)).toMatchObject({ activatedAt: day(2), retainedAt: null });
  });

  it('excludes future records and exact upper cutoffs and never retains without activation', async () => {
    const { userId, tick } = await fixture();
    await db.insert(boardseshTicks).values([tick(7), tick(10), tick(28)]);
    expect(await read(userId)).toMatchObject({ activatedAt: null, retainedAt: null });
    await db.insert(boardseshTicks).values(tick(0));
    expect(await read(userId, day(6))).toMatchObject({ activatedAt: signup, retainedAt: null });
    const late = await fixture();
    await db.insert(boardseshTicks).values([late.tick(1), late.tick(28)]);
    expect(await read(late.userId)).toMatchObject({ activatedAt: day(1), retainedAt: null });
  });

  it('requires the whole author-local day to fit and never uses the nominal hour to prove a return', async () => {
    const { userId, tick } = await fixture();
    await db.insert(boardseshTicks).values(
      [1, 2].map((offset) =>
        tick(offset, {
          reportingTimePrecision: 'day',
          reportingDate: day(offset).toISOString().slice(0, 10),
          reportingDateTimeZone: 'Europe/Amsterdam',
          reportingClimbedAt: day(offset).toISOString(),
        }),
      ),
    );
    expect(await read(userId)).toMatchObject({
      activatedAt: new Date('2026-11-02T22:59:59.999Z'),
      retainedAt: null,
      needsReview: true,
    });
    await db.insert(boardseshTicks).values(tick(3));
    expect(await read(userId)).toMatchObject({ retainedAt: day(3), needsReview: false });
  });

  it('flags a partially eligible day and a stale upstream timestamp for review', async () => {
    const { userId, tick } = await fixture();
    await db.insert(boardseshTicks).values([
      tick(0, {
        reportingTimePrecision: 'day',
        reportingDate: '2026-11-01',
        reportingDateTimeZone: 'UTC',
        reportingClimbedAt: signup.toISOString(),
      }),
      tick(1, { reportingTimePrecision: 'instant', reportingClimbedAt: day(2).toISOString() }),
    ]);
    expect(await read(userId)).toMatchObject({ activatedAt: null, retainedAt: null, needsReview: true });
  });
});
