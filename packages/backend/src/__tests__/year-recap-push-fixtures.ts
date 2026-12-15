/**
 * Climbers for the year recap push tests: a year of distinct Kilter sends,
 * some attempts, and a phone in a chosen state.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { vi } from 'vite-plus/test';
import { notificationDevices, notifications, userYearRecapPushes } from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  DAY_MS,
  insertClimb,
  insertClimber,
  insertDevice,
  insertTicks,
  type TickFixture,
} from './logbook-import-fixtures';

/** Climbs every climber here sends; a prefix of its own so a climber cleanup leaves them. */
export const CLIMB_PREFIX = 'yrp-climb-';
export const CLIMB_COUNT = 60;
export const climbUuid = (index: number) => `${CLIMB_PREFIX}${index}`;

export async function insertClimbPool(): Promise<void> {
  for (let index = 0; index < CLIMB_COUNT; index += 1) {
    await insertClimb(climbUuid(index), 'kilter');
  }
}

export type PhoneState = 'live' | 'none' | 'expired' | 'inactive';

/**
 * A climber whose `year` holds `sends` sends on distinct climbs, one a day from
 * 1 February at `hourUtc` (18:00 UTC by default, so 18 is their usual hour),
 * plus `attempts` attempts, and a phone in `phone` state at `now`. Every tick's
 * `updated_at` is its own `climbed_at`, long before any sweep in these tests.
 */
export async function climberWithYear(
  userId: string,
  now: Date,
  {
    sends,
    attempts = 0,
    year = 2026,
    phone = 'live',
    hourUtc = 18,
    origin = 'native',
  }: {
    sends: number;
    attempts?: number;
    year?: number;
    phone?: PhoneState;
    hourUtc?: number;
    origin?: TickFixture['origin'];
  },
): Promise<string> {
  await insertClimber(userId, new Date(Date.UTC(year - 1, 0, 1)));
  const firstDay = Date.UTC(year, 1, 1, hourUtc);
  const tick = (index: number, status: 'send' | 'attempt', offsetMs: number): TickFixture => {
    const climbedAt = new Date(firstDay + index * DAY_MS + offsetMs);
    return {
      climbUuid: climbUuid(status === 'send' ? index % CLIMB_COUNT : 0),
      status,
      origin,
      climbedAt,
      updatedAt: climbedAt,
    };
  };
  await insertTicks(userId, [
    ...Array.from({ length: sends }, (_, index) => tick(index, 'send', 0)),
    ...Array.from({ length: attempts }, (_, index) => tick(index, 'attempt', 60_000)),
  ]);
  if (phone !== 'none') {
    await insertDevice(userId, new Date(now.getTime() + (phone === 'expired' ? -1 : 30) * DAY_MS));
  }
  if (phone === 'inactive') {
    await db.update(notificationDevices).set({ active: false }).where(eq(notificationDevices.userId, userId));
  }
  return userId;
}

/** A pg-boss stand-in whose send answers `jobId` (null: the enqueue failed). */
export function fakeBoss(jobId: string | null = 'job-1') {
  const send = vi.fn(async () => (jobId === null ? null : `${jobId}-${randomUUID()}`));
  return { boss: { send } as unknown as PgBoss, send };
}

/** The years a climber has been claimed (pushed) for. */
export async function yearRecapClaims(userId: string) {
  return db
    .select({ recapYear: userYearRecapPushes.recapYear })
    .from(userYearRecapPushes)
    .where(and(eq(userYearRecapPushes.userId, userId), isNotNull(userYearRecapPushes.claimedAt)));
}

/** What the sweep remembers of a climber's year, claimed or not. */
export async function yearRecapStanding(userId: string, year = 2026) {
  const [row] = await db
    .select({
      sends: userYearRecapPushes.sends,
      sendHourUtc: userYearRecapPushes.sendHourUtc,
      checkedAt: userYearRecapPushes.checkedAt,
    })
    .from(userYearRecapPushes)
    .where(and(eq(userYearRecapPushes.userId, userId), eq(userYearRecapPushes.recapYear, year)));
  return row ?? null;
}

export async function yearRecapNotices(userId: string) {
  return db
    .select({ uuid: notifications.uuid, type: notifications.type, entityId: notifications.entityId })
    .from(notifications)
    .where(eq(notifications.recipientId, userId));
}
