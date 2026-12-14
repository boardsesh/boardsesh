import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { PgBoss } from 'pg-boss';
import { applyAuroraAscents } from '@boardsesh/aurora-sync/apply-user-logbook';
import { recordFirstImportedTick } from '@boardsesh/db/queries';
import { userLogbookImports } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { runLogbookArrivalSweep } from '../services/logbook-import/arrival-sweep';
import { getLogbookImports } from '../services/logbook-import/status';
import { ensureBackgroundJobSchema } from '../workers/families/__tests__/provider-sync-fixtures';
import {
  DAY_MS,
  ensureLogbookImportTables,
  insertClimb,
  insertClimber,
  insertCredential,
  insertTicks,
  removeLogbookFixtures,
} from './logbook-import-fixtures';
import { getWorkerDatabaseUrl } from './worker-db';

/**
 * `user_logbook_imports.first_imported_at`: when a brand's first imported tick
 * landed, frozen before any sync can rewrite `aurora_synced_at` and so re-date
 * the arrival.
 */

const PREFIX = 'lbi-first-';
const CLIMB = `${PREFIX}tension-climb`;
const climber = (name: string) => `${PREFIX}${name}`;
const ago = (days: number, from = new Date()) => new Date(from.getTime() - days * DAY_MS);
/** boardsesh_ticks keeps UTC wall time with no zone. */
const wallTime = (instant: Date) => instant.toISOString().replace('T', ' ').replace('Z', '');

async function storedFirstImport(userId: string, boardType = 'tension'): Promise<Date | null | undefined> {
  const [row] = await db
    .select({ firstImportedAt: userLogbookImports.firstImportedAt })
    .from(userLogbookImports)
    .where(and(eq(userLogbookImports.userId, userId), eq(userLogbookImports.boardType, boardType)));
  return row?.firstImportedAt;
}

/** One Tension ascent as Aurora sends it, with a comment that marks an upstream edit. */
function ascent(userId: string, comment: string) {
  return {
    uuid: `${userId}-ascent`,
    climb_uuid: CLIMB,
    angle: 40,
    is_mirror: false,
    attempt_id: 2,
    bid_count: 2,
    quality: null,
    difficulty: 21,
    is_benchmark: false,
    comment,
    climbed_at: '2024-03-01 18:00:00',
    created_at: '2024-03-01 18:05:00',
    is_listed: true,
  };
}

async function applyAscent(userId: string, comment: string): Promise<void> {
  await db.transaction((transaction) =>
    applyAuroraAscents(
      transaction as unknown as Parameters<typeof applyAuroraAscents>[0],
      'tension',
      userId,
      [ascent(userId, comment)],
      async () => {},
    ),
  );
}

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(CLIMB, 'tension');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await removeLogbookFixtures(PREFIX);
  await insertClimb(CLIMB, 'tension');
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
});

describe('first_imported_at', () => {
  it('keeps finishedAt when an upstream edit rewrites the only imported tick', async () => {
    const userId = climber('edited');
    await insertClimber(userId, ago(400));
    await insertCredential(userId, 'tension', { createdAt: ago(21), lastSyncAt: ago(20) });
    await applyAscent(userId, 'first copy');
    // The copy landed 20 days ago.
    const landedAt = ago(20);
    await db.execute(sql`
      UPDATE boardsesh_ticks SET aurora_synced_at = ${wallTime(landedAt)}::timestamp,
        updated_at = ${wallTime(landedAt)}::timestamp
      WHERE user_id = ${userId}`);

    await applyAscent(userId, 'edited upstream');

    const [rewritten] = await db.execute<{ comment: string; syncedAt: string }>(sql`
      SELECT comment, aurora_synced_at::text AS "syncedAt" FROM boardsesh_ticks WHERE user_id = ${userId}`);
    expect(rewritten.comment).toBe('edited upstream');
    expect(Date.parse(`${rewritten.syncedAt}Z`)).toBeGreaterThan(ago(1).getTime());
    expect(await storedFirstImport(userId)).toEqual(landedAt);
    const [status] = await getLogbookImports(userId);
    expect(status).toMatchObject({ boardType: 'tension', state: 'DONE', finishedAt: landedAt.toISOString() });
  });

  it('stores nothing without an imported tick and never moves a stored time', async () => {
    const userId = climber('once');
    await insertClimber(userId, ago(400));
    await insertTicks(userId, [{ climbUuid: CLIMB, boardType: 'tension', climbedAt: ago(30) }]);

    await recordFirstImportedTick(db, userId, 'tension');
    expect(await storedFirstImport(userId)).toBeUndefined();

    const landedAt = ago(10);
    await insertTicks(userId, [
      { climbUuid: CLIMB, boardType: 'tension', origin: 'aurora_pull', climbedAt: ago(900), auroraSyncedAt: landedAt },
    ]);
    await recordFirstImportedTick(db, userId, 'tension');
    expect(await storedFirstImport(userId)).toEqual(landedAt);

    // An earlier-dated row and a second call leave it alone.
    await insertTicks(userId, [
      { climbUuid: CLIMB, boardType: 'tension', origin: 'json_import', climbedAt: ago(800), auroraSyncedAt: ago(50) },
    ]);
    await recordFirstImportedTick(db, userId, 'tension');
    expect(await storedFirstImport(userId)).toEqual(landedAt);
  });

  it('keeps a relinked old logbook quiet after a sync rewrote every row', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'logbook-import-onboarding');
    const sweepAt = new Date('2032-09-01T12:00:00.000Z');
    const userId = climber('relinked');
    await insertClimber(userId, ago(400, sweepAt));
    await insertTicks(userId, [
      {
        climbUuid: CLIMB,
        boardType: 'tension',
        origin: 'aurora_pull',
        climbedAt: ago(900, sweepAt),
        auroraSyncedAt: ago(30, sweepAt),
      },
    ]);
    // The first copy's applier froze the arrival before any later write.
    await recordFirstImportedTick(db, userId, 'tension');
    // The relink's first sync rewrote every row.
    await db.execute(sql`
      UPDATE boardsesh_ticks SET aurora_synced_at = ${wallTime(ago(0.5, sweepAt))}::timestamp WHERE user_id = ${userId}`);
    await insertCredential(userId, 'tension', { createdAt: ago(1, sweepAt), lastSyncAt: ago(0.5, sweepAt) });
    const boss = { send: vi.fn(async () => 'job-1') } as unknown as PgBoss;

    expect(await runLogbookArrivalSweep(boss, sweepAt)).toEqual({ candidates: 1, pushed: 0, failures: 0, deferred: 0 });
    expect(await storedFirstImport(userId)).toEqual(ago(30, sweepAt));
  });

  it('stamps as a provider worker login and skips quietly for a login without the grant', async () => {
    const userId = climber('roles');
    await insertClimber(userId, ago(400));
    const landedAt = ago(3);
    await insertTicks(userId, [
      { climbUuid: CLIMB, boardType: 'tension', origin: 'aurora_pull', climbedAt: ago(900), auroraSyncedAt: landedAt },
    ]);
    const suffix = randomUUID().replaceAll('-', '');
    const granted = `lbi_worker_${suffix}`;
    const bare = `lbi_bare_${suffix}`;
    const owner = postgres(getWorkerDatabaseUrl(), { max: 1, onnotice: () => {} });
    const loginAs = (role: string) => {
      const url = new URL(getWorkerDatabaseUrl());
      url.searchParams.set('options', `-c role=${role}`);
      return postgres(url.toString(), { max: 1, onnotice: () => {} });
    };
    const clients: postgres.Sql[] = [];
    try {
      await owner.unsafe(`CREATE ROLE "${granted}" NOLOGIN`);
      await owner.unsafe(`CREATE ROLE "${bare}" NOLOGIN`);
      await ensureBackgroundJobSchema(owner, [`interactive-import=${granted}`]);
      const bareClient = loginAs(bare);
      const grantedClient = loginAs(granted);
      clients.push(bareClient, grantedClient);

      await drizzle(bareClient).transaction((transaction) => recordFirstImportedTick(transaction, userId, 'tension'));
      expect(await storedFirstImport(userId)).toBeUndefined();

      await drizzle(grantedClient).transaction((transaction) =>
        recordFirstImportedTick(transaction, userId, 'tension'),
      );
      expect(await storedFirstImport(userId)).toEqual(landedAt);
    } finally {
      await Promise.all(clients.map((client) => client.end()));
      for (const role of [granted, bare]) {
        await owner.unsafe(`DROP OWNED BY "${role}"`).catch(() => {});
        await owner.unsafe(`DROP ROLE IF EXISTS "${role}"`);
      }
      await owner.end();
    }
  }, 60_000);
});
