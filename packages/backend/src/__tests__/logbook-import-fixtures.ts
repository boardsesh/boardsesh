/**
 * Shared fixtures for the logbook import tests: the two tables the backend test
 * schema leaves out (the job ledger and MoonBoard import requests), climbers,
 * climbs and ticks with chosen timestamps.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inArray, like } from 'drizzle-orm';
import postgres from 'postgres';
import {
  auroraCredentials,
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  moonboardImportJobs,
  notificationDevices,
  notifications,
  userBoardMappings,
  userLogbookImports,
  userLogbookImportOffers,
  users,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import { getWorkerDatabaseUrl } from './worker-db';

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Every test reads the rules against this instant. */
export const NOW = new Date('2026-12-14T12:00:00.000Z');
export const daysBefore = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

const migration = (name: string) => readFileSync(new URL(`../../../db/drizzle/${name}.sql`, import.meta.url), 'utf8');

/** Create the job ledger and the MoonBoard request table when this worker DB has neither. */
export async function ensureLogbookImportTables(): Promise<void> {
  const owner = postgres(getWorkerDatabaseUrl(), { max: 1, onnotice: () => {} });
  try {
    const [present] = await owner`SELECT
      to_regclass('public.background_job_runs') AS ledger,
      to_regclass('public.moonboard_import_jobs') AS moonboard`;
    if (!present.ledger) {
      await owner.unsafe(migration('0241_background_job_runs'));
    }
    const [familyColumn] = await owner`SELECT 1 AS present FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'background_job_runs' AND column_name = 'family'`;
    if (!familyColumn) {
      await owner.unsafe(migration('0243_background_job_families'));
    }
    if (!present.moonboard) {
      await owner.unsafe(`DROP TABLE IF EXISTS moonboard_logbook_entries CASCADE`);
      await owner.unsafe(migration('0356_moonboard_oneoff_user_import'));
    }
  } finally {
    await owner.end();
  }
}

export async function insertClimber(userId: string, createdAt: Date): Promise<void> {
  await db.insert(users).values({ id: userId, email: `${userId}@test.com`, name: userId, createdAt });
}

export async function insertClimb(
  uuid: string,
  boardType: string,
  options: { name?: string; displayDifficulty?: number; angle?: number } = {},
): Promise<void> {
  await db
    .insert(boardClimbs)
    .values({
      uuid,
      boardType,
      layoutId: 1,
      setterUsername: 'logbook-setter',
      name: options.name ?? uuid,
      frames: 'p1r1',
      framesCount: 1,
      isDraft: false,
      isListed: true,
      compatibleSizeIds: [],
      requiredSetIds: [],
    })
    .onConflictDoNothing();
  if (options.displayDifficulty !== undefined) {
    await db
      .insert(boardClimbStats)
      .values({
        boardType,
        climbUuid: uuid,
        angle: options.angle ?? 40,
        displayDifficulty: options.displayDifficulty,
        ascensionistCount: 10,
      })
      .onConflictDoNothing();
  }
}

export type TickFixture = {
  climbUuid: string;
  boardType?: string;
  origin?: 'native' | 'aurora_pull' | 'kilter_pull' | 'json_import' | 'moonboard_import';
  status?: 'flash' | 'send' | 'attempt';
  difficulty?: number | null;
  angle?: number;
  climbedAt: Date;
  /** When Boardsesh stored it; defaults to climbedAt. An Aurora pull copies the upstream log's instead. */
  createdAt?: Date;
  /** Stamped by an Aurora pull or JSON import when it writes the row. */
  auroraSyncedAt?: Date;
  /** The sync cursor; defaults to the database's now(). */
  updatedAt?: Date;
};

export async function insertTicks(userId: string, ticks: readonly TickFixture[]): Promise<void> {
  if (ticks.length === 0) {
    return;
  }
  await db.insert(boardseshTicks).values(
    ticks.map((tick) => ({
      uuid: randomUUID(),
      userId,
      boardType: tick.boardType ?? 'kilter',
      climbUuid: tick.climbUuid,
      angle: tick.angle ?? 40,
      origin: tick.origin ?? 'native',
      status: tick.status ?? 'send',
      attemptCount: 1,
      difficulty: tick.difficulty ?? null,
      climbedAt: tick.climbedAt.toISOString(),
      createdAt: (tick.createdAt ?? tick.climbedAt).toISOString(),
      auroraSyncedAt: tick.auroraSyncedAt?.toISOString() ?? null,
      ...(tick.updatedAt ? { updatedAt: tick.updatedAt.toISOString() } : {}),
    })),
  );
}

export async function insertCredential(
  userId: string,
  boardType: string,
  values: { syncStatus?: string; lastSyncAt?: Date | null; createdAt?: Date } = {},
): Promise<void> {
  await db.insert(auroraCredentials).values({
    userId,
    boardType,
    syncStatus: values.syncStatus ?? 'active',
    lastSyncAt: values.lastSyncAt ?? null,
    createdAt: values.createdAt ?? NOW,
  });
}

export async function insertMapping(userId: string, boardType: string): Promise<void> {
  await db.insert(userBoardMappings).values({ userId, boardType, boardUsername: userId, linkedAt: NOW });
}

export async function insertMoonBoardJob(
  userId: string,
  values: { status: 'pending' | 'running' | 'retryable' | 'needs-attention' | 'complete' | 'cancelled' } & {
    lastError?: string | null;
    completedAt?: Date | null;
  },
): Promise<void> {
  await db.insert(moonboardImportJobs).values({
    userId,
    accountId: `${userId}-account`,
    credentialVersion: 'v1',
    requestId: randomUUID(),
    requestedAt: daysBefore(1),
    status: values.status,
    lastError: values.lastError ?? null,
    completedAt: values.completedAt ?? null,
  });
}

export async function insertDevice(
  userId: string,
  expiresAt: Date = new Date(NOW.getTime() + 30 * DAY_MS),
): Promise<void> {
  await db.insert(notificationDevices).values({
    installationId: `${userId}-phone`,
    userId,
    token: `${userId}-token`,
    platform: 'ios',
    locale: 'en-US',
    active: true,
    expiresAt,
  });
}

/** Remove every row a test with this id prefix wrote. */
export async function removeLogbookFixtures(prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  const climbers = (await db.select({ id: users.id }).from(users).where(like(users.id, pattern))).map(({ id }) => id);
  if (climbers.length > 0) {
    await db.delete(boardseshTicks).where(inArray(boardseshTicks.userId, climbers));
    await db.delete(notifications).where(inArray(notifications.recipientId, climbers));
    await db.delete(notificationDevices).where(inArray(notificationDevices.userId, climbers));
    await db.delete(moonboardImportJobs).where(inArray(moonboardImportJobs.userId, climbers));
    await db.delete(auroraCredentials).where(inArray(auroraCredentials.userId, climbers));
    await db.delete(userBoardMappings).where(inArray(userBoardMappings.userId, climbers));
    await db.delete(userLogbookImports).where(inArray(userLogbookImports.userId, climbers));
    await db.delete(userLogbookImportOffers).where(inArray(userLogbookImportOffers.userId, climbers));
    await db.delete(users).where(inArray(users.id, climbers));
  }
  await db.delete(boardClimbStats).where(like(boardClimbStats.climbUuid, pattern));
  await db.delete(boardClimbs).where(like(boardClimbs.uuid, pattern));
}
