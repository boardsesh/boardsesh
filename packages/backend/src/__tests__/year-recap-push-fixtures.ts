/**
 * Climbers for the year recap push tests: a year of distinct Kilter sends,
 * some attempts, and a phone in a chosen state.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { vi } from 'vite-plus/test';
import { notificationDevices, notifications, userYearRecapPushes } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { DAY_MS, insertClimb, insertClimber, insertDevice, insertTicks } from './logbook-import-fixtures';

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
 * 1 February, plus `attempts` attempts, and a phone in `phone` state at `now`.
 */
export async function climberWithYear(
  userId: string,
  now: Date,
  {
    sends,
    attempts = 0,
    year = 2026,
    phone = 'live',
  }: { sends: number; attempts?: number; year?: number; phone?: PhoneState },
): Promise<string> {
  await insertClimber(userId, new Date(Date.UTC(year - 1, 0, 1)));
  const firstDay = Date.UTC(year, 1, 1, 18);
  await insertTicks(userId, [
    ...Array.from({ length: sends }, (_, index) => ({
      climbUuid: climbUuid(index % CLIMB_COUNT),
      status: 'send' as const,
      climbedAt: new Date(firstDay + index * DAY_MS),
    })),
    ...Array.from({ length: attempts }, (_, index) => ({
      climbUuid: climbUuid(0),
      status: 'attempt' as const,
      climbedAt: new Date(firstDay + index * DAY_MS + 60_000),
    })),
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

export async function yearRecapClaims(userId: string) {
  return db
    .select({ recapYear: userYearRecapPushes.recapYear })
    .from(userYearRecapPushes)
    .where(eq(userYearRecapPushes.userId, userId));
}

export async function yearRecapNotices(userId: string) {
  return db
    .select({ uuid: notifications.uuid, type: notifications.type, entityId: notifications.entityId })
    .from(notifications)
    .where(eq(notifications.recipientId, userId));
}
