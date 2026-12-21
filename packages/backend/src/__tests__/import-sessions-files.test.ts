import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { v5 as uuidv5 } from 'uuid';
import type { MoonBoardExportLogRow } from '@boardsesh/shared-schema';
import { auroraExportSchema, importJsonExportData } from '@boardsesh/aurora-sync/json-import';
import { db } from '../db/client';
import { importMoonBoardExportData } from '../services/moonboard-import';
import {
  BACKDATED,
  EVENING,
  HOUR,
  expectAllInExplicitSession,
  expectEveningAndBackdatedSessions,
  expectImportKeptWithoutSessions,
  expectNoSessions,
  groupingSnapshot,
  insertExplicitSession,
  removeClimber,
  seedClimber,
  storedClimbedAt,
  tickGrouping,
  whileNewSessionsAreRefused,
} from './helpers/imported-sessions';
import { pausingAtTickLock, saveLiveTick, settlesWithin, waitForTickLockWaiter } from './helpers/tick-lock-contention';

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => undefined),
}));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({ publishDebouncedSessionStats: vi.fn() }));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

/**
 * The file imports (an Aurora JSON export, a MoonBoard CSV) group what they
 * write into inferred sessions (epic #8761). Before this, every json_import and
 * moonboard_import tick had no session.
 */

const JSON_USER = 'import-sessions-json';
const MOON_USER = 'import-sessions-moon';
const JSON_CLIMB_UUID = 'import-sessions-json-climb';
const JSON_CLIMB_NAME = 'Import Sessions Fixture';
const OTHER_CLIMB_UUID = 'import-sessions-other-climb';
const MOON_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const MOON_PROBLEMS = [884101, 884102, 884103];

const importDb = db as unknown as Parameters<typeof importJsonExportData>[0];
const moonDb = db as unknown as Parameters<typeof importMoonBoardExportData>[0];

/** Climb times as the Aurora export writes them: naive UTC wall clock. */
const exportTime = (epochMs: number) => storedClimbedAt(epochMs).slice(0, 19);

function jsonExport(ascentTimes: number[], attemptTimes: number[] = []) {
  return auroraExportSchema.parse({
    user: { username: 'import-sessions' },
    ascents: ascentTimes.map((climbedAtMs) => ({
      climb: JSON_CLIMB_NAME,
      angle: 40,
      count: 2,
      stars: 3,
      climbed_at: exportTime(climbedAtMs),
      created_at: exportTime(climbedAtMs),
      grade: '7a',
    })),
    attempts: attemptTimes.map((climbedAtMs) => ({
      climb: JSON_CLIMB_NAME,
      angle: 40,
      count: 3,
      climbed_at: exportTime(climbedAtMs),
      created_at: exportTime(climbedAtMs),
    })),
    circuits: [],
    climbs: [],
    likes: [],
  });
}

const importJson = (ascentTimes: number[], attemptTimes: number[] = []) =>
  importJsonExportData(importDb, JSON_USER, 'tension', jsonExport(ascentTimes, attemptTimes));

/** dd/mm/yy, the MoonBoard CSV's date-only column (imported as noon UTC). */
function moonDate(epochMs: number): string {
  const date = new Date(epochMs);
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${String(date.getUTCFullYear()).slice(2)}`;
}

const NOON = 6 * HOUR;
function moonRow(lineNumber: number, problemId: number, climbedAtMs: number): MoonBoardExportLogRow {
  return { lineNumber, problemId, grade: '6A+', tries: 'Flashed', attempts: 1, rating: 4, date: moonDate(climbedAtMs) };
}

const moonRows = [
  moonRow(1, MOON_PROBLEMS[0], EVENING),
  moonRow(2, MOON_PROBLEMS[1], BACKDATED),
  moonRow(3, MOON_PROBLEMS[2], EVENING),
];

const importMoon = (logs: MoonBoardExportLogRow[], handle = moonDb) =>
  importMoonBoardExportData(handle, MOON_USER, { user: { username: 'import-sessions' }, logs }, () => {});

/**
 * Run an import that stops right after it takes the climber's tick lock, log a live
 * tick meanwhile, and prove the live save queued on that lock until the import committed.
 */
async function liveSaveDuringImport(
  userId: string,
  runImport: (handle: typeof db) => Promise<unknown>,
  liveSave: () => Promise<unknown>,
): Promise<void> {
  const paused = pausingAtTickLock(db);
  const importRun = runImport(paused.handle);
  await settlesWithin(paused.lockHeld, 5_000);
  let saveSettled = false;
  const save = liveSave().finally(() => {
    saveSettled = true;
  });
  try {
    await waitForTickLockWaiter(userId);
    expect(saveSettled).toBe(false);
  } finally {
    paused.release();
    await importRun;
  }
  await settlesWithin(save, 5_000);
}

async function expectOneSession(userId: string, tickCount: number): Promise<void> {
  const sessionIds = (await tickGrouping(userId)).map((tick) => tick.sessionId);
  expect(sessionIds).toHaveLength(tickCount);
  expect(sessionIds[0]).not.toBeNull();
  expect(new Set(sessionIds).size).toBe(1);
}

beforeAll(async () => {
  await db.execute(
    sql`CREATE UNIQUE INDEX IF NOT EXISTS boardsesh_ticks_aurora_id_unique ON boardsesh_ticks (aurora_id)`,
  );
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at)
    VALUES (${JSON_CLIMB_UUID}, 'tension', 1, 'test-setter', ${JSON_CLIMB_NAME}, 'p1r1', 1, false, true, 0, 100, 0, 150, '2024-01-01')
    ON CONFLICT (uuid) DO NOTHING`);
  for (const problemId of MOON_PROBLEMS) {
    const climbUuid = uuidv5(`moonboard:${problemId}`, MOON_NAMESPACE);
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, angle)
      VALUES (${climbUuid}, 'moonboard', 2, ${'Import sessions fixture ' + problemId}, 40)
      ON CONFLICT (uuid) DO NOTHING`);
    await db.execute(sql`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty)
      VALUES ('moonboard', ${climbUuid}, 40, 17)
      ON CONFLICT DO NOTHING`);
  }
});

afterAll(async () => {
  await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${JSON_CLIMB_UUID}`);
});

describe('file imports group imported ticks into sessions', () => {
  beforeEach(async () => {
    vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'true');
    for (const userId of [JSON_USER, MOON_USER]) {
      await removeClimber(userId);
      await seedClimber(userId);
    }
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const userId of [JSON_USER, MOON_USER]) {
      await removeClimber(userId);
    }
  });

  describe('Aurora JSON export (json_import)', () => {
    it('groups a back-dated export by the eight-hour gap, sends and attempts together', async () => {
      await importJson([EVENING, BACKDATED], [EVENING + HOUR]);
      expectEveningAndBackdatedSessions(await tickGrouping(JSON_USER));
    });

    it('changes nothing when the same export is imported again', async () => {
      await importJson([EVENING, BACKDATED], [EVENING + HOUR]);
      const before = await groupingSnapshot(JSON_USER);
      await importJson([EVENING, BACKDATED], [EVENING + HOUR]);
      expect(await groupingSnapshot(JSON_USER)).toEqual(before);
    });

    it('keeps a locally moved tick and its new stars when the same JSON file returns', async () => {
      vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
      await importJson([EVENING], [EVENING + HOUR]);
      await db.execute(
        sql`UPDATE boardsesh_ticks SET angle=45, quality=2, updated_at=now() WHERE user_id=${JSON_USER}`,
      );
      await db.execute(sql`DELETE FROM board_climb_ratings WHERE user_id=${JSON_USER}`);
      const replay = await importJson([EVENING], [EVENING + HOUR]);
      expect(replay.ascents).toMatchObject({ imported: 0, skipped: 1 });
      expect(replay.attempts).toMatchObject({ imported: 0, skipped: 1 });
      const rows = await db.execute(sql`SELECT angle, quality FROM boardsesh_ticks WHERE user_id=${JSON_USER}`);
      expect([...rows]).toEqual([
        { angle: 45, quality: 2 },
        { angle: 45, quality: 2 },
      ]);
      const votes = await db.execute(sql`SELECT angle FROM board_climb_ratings WHERE user_id=${JSON_USER}`);
      expect([...votes]).toEqual([]);
    });

    it('puts an imported climb inside an explicit session into that session', async () => {
      const explicitId = await insertExplicitSession(JSON_USER, 'tension', OTHER_CLIMB_UUID, EVENING - HOUR / 2);
      await importJson([EVENING], [EVENING + HOUR]);
      await expectAllInExplicitSession(JSON_USER, explicitId);
    });

    it('writes no sessions while INFERRED_SESSIONS_ENABLED is off', async () => {
      vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'false');
      await importJson([EVENING, BACKDATED], [EVENING + HOUR]);
      expectNoSessions(await tickGrouping(JSON_USER));
    });

    it('keeps the export when the grouping fails inside its transaction', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await whileNewSessionsAreRefused(JSON_USER, () => importJson([EVENING, BACKDATED], [EVENING + HOUR]));
        expect(warn).toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
      await expectImportKeptWithoutSessions(JSON_USER, 3);
    });

    it('holds a live save until its write transaction commits, then groups it in', async () => {
      await liveSaveDuringImport(
        JSON_USER,
        (handle) =>
          importJsonExportData(
            handle as unknown as typeof importDb,
            JSON_USER,
            'tension',
            jsonExport([EVENING], [EVENING + HOUR]),
          ),
        () => saveLiveTick(JSON_USER, 'tension', JSON_CLIMB_UUID, EVENING + HOUR / 2),
      );
      await expectOneSession(JSON_USER, 3);
    });
  });

  describe('MoonBoard CSV (moonboard_import)', () => {
    it('groups a back-dated logbook by the eight-hour gap', async () => {
      const result = await importMoon(moonRows);
      expect(result.ticks.imported).toBe(3);
      expectEveningAndBackdatedSessions(await tickGrouping(MOON_USER));
    });

    it('changes nothing when the same CSV is imported again', async () => {
      await importMoon(moonRows);
      const before = await groupingSnapshot(MOON_USER);
      await importMoon(moonRows);
      expect(await groupingSnapshot(MOON_USER)).toEqual(before);
    });

    it('puts an imported climb inside an explicit session into that session', async () => {
      // CSV rows carry a date only and land at noon UTC; the session ran 11:30.
      const explicitId = await insertExplicitSession(
        MOON_USER,
        'moonboard',
        OTHER_CLIMB_UUID,
        EVENING - NOON - HOUR / 2,
      );
      await importMoon([moonRows[0], moonRows[2]]);
      await expectAllInExplicitSession(MOON_USER, explicitId);
    });

    it('writes no sessions while INFERRED_SESSIONS_ENABLED is off', async () => {
      vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'false');
      await importMoon(moonRows);
      expectNoSessions(await tickGrouping(MOON_USER));
    });

    it('keeps the logbook when the grouping fails after the inserts', async () => {
      const result = await whileNewSessionsAreRefused(MOON_USER, () => importMoon(moonRows));
      expect(result.ticks.imported).toBe(3);
      await expectImportKeptWithoutSessions(MOON_USER, 3);
    });

    it('holds a live save until its grouping transaction commits, then groups it in', async () => {
      // The inserts commit batch by batch; the lock is taken by the grouping transaction.
      const liveClimbUuid = uuidv5(`moonboard:${MOON_PROBLEMS[1]}`, MOON_NAMESPACE);
      await liveSaveDuringImport(
        MOON_USER,
        (handle) => importMoon([moonRows[0], moonRows[2]], handle as unknown as typeof moonDb),
        () => saveLiveTick(MOON_USER, 'moonboard', liveClimbUuid, EVENING - NOON + HOUR / 2),
      );
      await expectOneSession(MOON_USER, 3);
    });
  });
});
